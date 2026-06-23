import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'

const projectDir = resolve(process.env.COWART_PROJECT_DIR ?? process.cwd())
const canvasDir = resolve(process.env.COWART_CANVAS_DIR ?? join(projectDir, 'canvas'))
const canvasFile = join(canvasDir, 'cowart-canvas.json')
const selectionFile = join(canvasDir, 'cowart-selection.json')
const viewStateFile = join(canvasDir, 'cowart-view-state.json')
const generationRequestFile = join(canvasDir, 'cowart-generation-request.json')
const canvasPagesDir = join(canvasDir, 'pages')
const canvasAssetsDir = join(canvasDir, 'assets')
const pagesManifestFile = join(canvasPagesDir, 'manifest.json')
const canvasFileName = 'cowart-canvas.json'
const pageIdPrefix = 'page:'
const globalAssetsRoute = '/assets/'
const pageAssetsRoute = '/page-assets/'
const canvasEventClients = new Set()
const generationEventClients = new Set()
let canvasEventVersion = 0
let generationEventVersion = 0
const generationTerminalRetainMs = 45 * 1000
const generationStaleActiveMs = 5 * 60 * 1000
const generationActiveStatuses = new Set(['running', 'inserting'])
const generationProgressByStatus = {
  pending: 18,
  running: 58,
  inserting: 82,
  done: 100,
  error: 100
}

const mimeTypes = new Map([
  ['.apng', 'image/apng'],
  ['.avif', 'image/avif'],
  ['.gif', 'image/gif'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.webp', 'image/webp']
])

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify(payload))
}

function sendCanvasEvent(res, payload) {
  res.write(`event: canvas-changed\n`)
  res.write(`id: ${payload.version}\n`)
  res.write(`data: ${JSON.stringify(payload)}\n\n`)
}

function sendGenerationEvent(res, payload) {
  res.write(`event: generation-request\n`)
  res.write(`id: ${payload.version}\n`)
  res.write(`data: ${JSON.stringify(payload)}\n\n`)
}

function broadcastCanvasChanged(result) {
  const payload = {
    version: ++canvasEventVersion,
    updatedAt: new Date().toISOString(),
    storage: result.storage,
    paths: result.paths
  }

  for (const client of canvasEventClients) {
    if (client.destroyed) {
      canvasEventClients.delete(client)
      continue
    }

    try {
      sendCanvasEvent(client, payload)
    } catch {
      canvasEventClients.delete(client)
    }
  }
}

function broadcastGenerationRequestChanged(request) {
  const payload = {
    version: ++generationEventVersion,
    updatedAt: new Date().toISOString(),
    request
  }

  for (const client of generationEventClients) {
    if (client.destroyed) {
      generationEventClients.delete(client)
      continue
    }

    try {
      sendGenerationEvent(client, payload)
    } catch {
      generationEventClients.delete(client)
    }
  }
}

function readRequestBody(req) {
  return new Promise((resolveBody, rejectBody) => {
    let body = ''
    req.setEncoding('utf8')
    req.on('data', (chunk) => {
      body += chunk
      if (body.length > 50 * 1024 * 1024) {
        rejectBody(new Error('Canvas payload is too large.'))
        req.destroy()
      }
    })
    req.on('end', () => resolveBody(body))
    req.on('error', rejectBody)
  })
}

function isSnapshot(value) {
  return value && typeof value === 'object' && value.store && value.schema
}

function normalizeCanvasSnapshotForTldraw(snapshot) {
  if (!isSnapshot(snapshot)) return snapshot

  let changed = false
  const store = {}
  for (const [id, record] of Object.entries(snapshot.store)) {
    if (record?.typeName !== 'shape' || record.type !== 'image') {
      store[id] = record
      continue
    }

    const props = record.props && typeof record.props === 'object' ? record.props : {}
    const nextProps = { ...props }
    if (nextProps.crop === undefined) nextProps.crop = null
    if (typeof nextProps.flipX !== 'boolean') nextProps.flipX = false
    if (typeof nextProps.flipY !== 'boolean') nextProps.flipY = false
    if (typeof nextProps.altText !== 'string') nextProps.altText = ''

    if (
      nextProps !== props &&
      (nextProps.crop !== props.crop ||
        nextProps.flipX !== props.flipX ||
        nextProps.flipY !== props.flipY ||
        nextProps.altText !== props.altText)
    ) {
      changed = true
      store[id] = {
        ...record,
        props: nextProps
      }
      continue
    }

    store[id] = record
  }

  return changed
    ? {
        ...snapshot,
        store
      }
    : snapshot
}

function isSelectionState(value) {
  return value && typeof value === 'object' && Array.isArray(value.selectedShapes)
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function createGenerationRequestId() {
  return `cowart-imagegen-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function generationRequestFingerprint(value) {
  if (!value || typeof value !== 'object') return null
  return JSON.stringify({
    prompt: nonEmptyString(value.prompt) ?? '',
    mode: value.mode ?? null,
    quality: value.quality ?? null,
    sizePreset: value.sizePreset ?? null,
    orientation: value.orientation ?? null,
    outputFormat: value.outputFormat ?? null,
    backgroundMode: value.backgroundMode ?? null,
    referenceSource: value.referenceSource ?? null,
    referenceIntent: value.referenceIntent ?? null,
    referenceShapeId: value.referenceShapeId ?? null,
    sourceShapeId: value.sourceShapeId ?? null,
    shapeId: value.shapeId ?? null,
    pageId: value.pageId ?? null,
    customWidth: value.customWidth ?? null,
    customHeight: value.customHeight ?? null
  })
}

function isActiveGenerationRequest(value) {
  return value && generationActiveStatuses.has(value.status)
}

function normalizeGenerationRequestForSave(request, existingRequest = null) {
  const now = new Date().toISOString()
  const status = request.status || 'pending'
  const requestId =
    nonEmptyString(request.requestId) ||
    (existingRequest && request.status !== 'pending' ? nonEmptyString(existingRequest.requestId) : null) ||
    createGenerationRequestId()
  const fingerprint = nonEmptyString(request.fingerprint) || generationRequestFingerprint(request)
  const createdAt =
    nonEmptyString(request.createdAt) ||
    (request.status === 'pending' ? nonEmptyString(existingRequest?.createdAt) : null) ||
    now
  const acceptedAt =
    nonEmptyString(request.acceptedAt) ||
    (request.status === 'pending' ? nonEmptyString(existingRequest?.acceptedAt) : null) ||
    now
  const progressValue =
    isFiniteNumber(request.progressValue) ? request.progressValue : generationProgressByStatus[status] ?? 0

  return {
    ...(existingRequest && requestId === existingRequest.requestId ? existingRequest : {}),
    ...request,
    requestId,
    fingerprint,
    status,
    prompt: request.prompt.trim(),
    createdAt,
    acceptedAt,
    updatedAt: now,
    progressValue,
    stage: nonEmptyString(request.stage) || status,
    completedAt:
      nonEmptyString(request.completedAt) ||
      (['done', 'error'].includes(status) ? now : existingRequest?.completedAt)
  }
}

function isViewState(value) {
  const viewport = value?.viewport
  const hasValidViewport =
    viewport === null ||
    viewport === undefined ||
    (typeof viewport === 'object' &&
      isFiniteNumber(viewport.width) &&
      isFiniteNumber(viewport.height))

  return (
    value &&
    typeof value === 'object' &&
    value.version === 1 &&
    (value.currentPageId === null || typeof value.currentPageId === 'string') &&
    value.camera &&
    typeof value.camera === 'object' &&
    isFiniteNumber(value.camera.x) &&
    isFiniteNumber(value.camera.y) &&
    isFiniteNumber(value.camera.z) &&
    hasValidViewport
  )
}

function isGenerationRequestState(value) {
  const optionalString = (field) =>
    value[field] === null || value[field] === undefined || typeof value[field] === 'string'
  const optionalNumberOrString = (field) =>
    value[field] === null ||
    value[field] === undefined ||
    typeof value[field] === 'number' ||
    typeof value[field] === 'string'

  return (
    value &&
    typeof value === 'object' &&
    value.version === 1 &&
    value.type === 'cowart-imagegen-prompt' &&
    typeof value.prompt === 'string' &&
    value.prompt.trim().length > 0 &&
    typeof value.status === 'string' &&
    (value.shapeId === null || value.shapeId === undefined || typeof value.shapeId === 'string') &&
    (value.pageId === null || value.pageId === undefined || typeof value.pageId === 'string') &&
    optionalString('mode') &&
    optionalString('quality') &&
    optionalString('sizePreset') &&
    optionalString('orientation') &&
    optionalString('outputFormat') &&
    optionalString('backgroundMode') &&
    optionalString('referenceSource') &&
    optionalString('referenceIntent') &&
    optionalString('referenceShapeId') &&
    optionalString('sourceShapeId') &&
    optionalNumberOrString('customWidth') &&
    optionalNumberOrString('customHeight')
  )
}

function generationRequestTerminalAt(value) {
  const raw = value?.completedAt ?? value?.updatedAt
  const time = typeof raw === 'string' ? Date.parse(raw) : NaN
  return Number.isFinite(time) ? time : null
}

function isExpiredGenerationRequest(value) {
  if (!value || !['done', 'error'].includes(value.status)) return false
  const terminalAt = generationRequestTerminalAt(value)
  if (terminalAt === null) return false
  return Date.now() - terminalAt > generationTerminalRetainMs
}

function generationRequestLastActiveAt(value) {
  const raw =
    value?.updatedAt ??
    value?.startedAt ??
    value?.claimedAt ??
    value?.acceptedAt ??
    value?.createdAt ??
    value?.requestedAt
  const time = typeof raw === 'string' ? Date.parse(raw) : NaN
  return Number.isFinite(time) ? time : null
}

function isStaleActiveGenerationRequest(value) {
  if (!isActiveGenerationRequest(value)) return false
  const activeAt = generationRequestLastActiveAt(value)
  if (activeAt === null) return false
  return Date.now() - activeAt > generationStaleActiveMs
}

function staleGenerationRequestError(value) {
  const now = new Date().toISOString()
  return {
    ...value,
    status: 'error',
    stage: 'stale-timeout',
    progressValue: 100,
    progressMessage: 'AI task timed out and was stopped. Please submit again.',
    errorMessage: 'Cowart did not receive a Codex update for more than five minutes.',
    updatedAt: now,
    completedAt: now
  }
}

async function readGenerationRequestState() {
  let request = await readJsonFile(generationRequestFile)
  if (isExpiredGenerationRequest(request)) {
    await rm(generationRequestFile, { force: true })
    return null
  }
  if (isStaleActiveGenerationRequest(request)) {
    request = staleGenerationRequestError(request)
    await writeJsonAtomic(generationRequestFile, request)
  }
  return request
}

async function readGenerationRequestStateOrNull() {
  try {
    return await readGenerationRequestState()
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

function isSafeChildPath(parent, child) {
  const pathToChild = relative(parent, child)
  return pathToChild && !pathToChild.startsWith('..') && !pathToChild.includes(`..${sep}`)
}

function pageDirName(pageId) {
  return encodeURIComponent(pageId.replace(pageIdPrefix, ''))
}

function pageFilePath(pageId) {
  return join(canvasPagesDir, pageDirName(pageId), canvasFileName)
}

function pageAssetsDir(pageId) {
  return join(canvasPagesDir, pageDirName(pageId), 'assets')
}

function pageAssetUrl(pageId, fileName) {
  return `${pageAssetsRoute}${pageDirName(pageId)}/${encodeURIComponent(fileName)}`
}

function getPageRecords(snapshot) {
  return Object.values(snapshot.store)
    .filter((record) => record?.typeName === 'page')
    .sort((a, b) => String(a.index ?? '').localeCompare(String(b.index ?? '')))
}

function getAssetIdsForShapes(shapes) {
  return new Set(
    shapes
      .map((shape) => shape?.props?.assetId)
      .filter((assetId) => typeof assetId === 'string')
  )
}

function getShapeRecordsForPage(snapshot, pageId) {
  const shapesByParent = new Map()
  for (const record of Object.values(snapshot.store)) {
    if (record?.typeName !== 'shape') continue
    const siblings = shapesByParent.get(record.parentId) ?? []
    siblings.push(record)
    shapesByParent.set(record.parentId, siblings)
  }

  const shapes = []
  const queue = [...(shapesByParent.get(pageId) ?? [])]
  while (queue.length > 0) {
    const shape = queue.shift()
    shapes.push(shape)
    queue.push(...(shapesByParent.get(shape.id) ?? []))
  }
  return shapes
}

function isBindingForShapes(record, shapeIds) {
  if (record?.typeName !== 'binding') return false
  const fromId = record.fromId ?? record.props?.fromId
  const toId = record.toId ?? record.props?.toId
  return shapeIds.has(fromId) || shapeIds.has(toId)
}

function snapshotForPage(snapshot, page) {
  const pageId = page.id
  const pageShapes = getShapeRecordsForPage(snapshot, pageId)
  const shapeIds = new Set(pageShapes.map((shape) => shape.id))
  const assetIds = getAssetIdsForShapes(pageShapes)
  const store = {}

  for (const record of Object.values(snapshot.store)) {
    if (!record?.id) continue
    if (record.typeName === 'page') {
      if (record.id === pageId) store[record.id] = record
      continue
    }
    if (record.typeName === 'shape') {
      if (shapeIds.has(record.id)) store[record.id] = record
      continue
    }
    if (record.typeName === 'asset') {
      if (assetIds.has(record.id)) store[record.id] = record
      continue
    }
    if (record.typeName === 'binding') {
      if (isBindingForShapes(record, shapeIds)) store[record.id] = record
      continue
    }
    store[record.id] = record
  }

  return {
    schema: snapshot.schema,
    store
  }
}

function extensionFromMimeType(mimeType) {
  switch (mimeType) {
    case 'image/apng':
      return '.apng'
    case 'image/avif':
      return '.avif'
    case 'image/gif':
      return '.gif'
    case 'image/jpeg':
      return '.jpg'
    case 'image/png':
      return '.png'
    case 'image/svg+xml':
      return '.svg'
    case 'image/webp':
      return '.webp'
    default:
      return '.bin'
  }
}

function sanitizeAssetFileName(name, fallbackName, mimeType) {
  const rawName = basename(String(name || fallbackName || 'asset'))
  const extension = extname(rawName) || extensionFromMimeType(mimeType)
  const baseName = rawName
    .slice(0, rawName.length - extname(rawName).length)
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `${baseName || 'asset'}${extension}`
}

function parseDataUrl(src) {
  const match = /^data:([^;,]+)?(?:;[^,]*)?,(.*)$/s.exec(src)
  if (!match) return null
  const mimeType = match[1] || 'application/octet-stream'
  const encoded = match[2]
  const isBase64 = /^data:[^,]*;base64,/i.test(src)
  const buffer = isBase64 ? Buffer.from(encoded, 'base64') : Buffer.from(decodeURIComponent(encoded))
  return { buffer, mimeType }
}

function localAssetFilePathFromUrl(src) {
  let route = null
  let baseDir = null
  if (src.startsWith(globalAssetsRoute)) {
    route = globalAssetsRoute
    baseDir = canvasAssetsDir
  } else if (src.startsWith(pageAssetsRoute)) {
    const parts = src.slice(pageAssetsRoute.length).split('/')
    const pageDir = decodeURIComponent(parts.shift() ?? '')
    if (!pageDir || parts.length === 0) return null
    const filePath = resolve(join(canvasPagesDir, pageDir, 'assets'), ...parts.map(decodeURIComponent))
    return isSafeChildPath(join(canvasPagesDir, pageDir, 'assets'), filePath) ? filePath : null
  } else {
    return null
  }

  const requestedPath = decodeURIComponent(src.slice(route.length))
  const filePath = resolve(baseDir, requestedPath)
  return isSafeChildPath(baseDir, filePath) ? filePath : null
}

async function localizePageAsset(asset, pageId) {
  const src = asset?.props?.src
  if (!src || typeof src !== 'string' || /^https?:\/\//.test(src)) return asset

  const currentPagePrefix = `${pageAssetsRoute}${pageDirName(pageId)}/`
  if (src.startsWith(currentPagePrefix)) return asset

  const localizedAsset = structuredClone(asset)
  const dataUrl = src.startsWith('data:') ? parseDataUrl(src) : null
  const sourceFilePath = dataUrl ? null : localAssetFilePathFromUrl(src)
  if (!dataUrl && !sourceFilePath) return localizedAsset

  const fileName = sanitizeAssetFileName(
    dataUrl ? null : localizedAsset.props.name,
    sourceFilePath ? basename(sourceFilePath) : localizedAsset.id.replace(':', '-'),
    dataUrl?.mimeType ?? localizedAsset.props.mimeType
  )
  const destinationDir = pageAssetsDir(pageId)
  const destinationPath = join(destinationDir, fileName)

  await mkdir(destinationDir, { recursive: true })
  if (dataUrl) {
    await writeFile(destinationPath, dataUrl.buffer)
    localizedAsset.props.mimeType = localizedAsset.props.mimeType ?? dataUrl.mimeType
    localizedAsset.props.fileSize = dataUrl.buffer.length
  } else if (resolve(sourceFilePath) !== resolve(destinationPath)) {
    await copyFile(sourceFilePath, destinationPath)
    localizedAsset.props.fileSize = (await stat(destinationPath)).size
  }

  localizedAsset.props.name = fileName
  localizedAsset.props.src = pageAssetUrl(pageId, fileName)
  return localizedAsset
}

async function localizePageAssets(pageSnapshot, pageId) {
  const entries = await Promise.all(
    Object.entries(pageSnapshot.store).map(async ([id, record]) => {
      if (record?.typeName !== 'asset') return [id, record]
      return [id, await localizePageAsset(record, pageId)]
    })
  )
  return {
    ...pageSnapshot,
    store: Object.fromEntries(entries)
  }
}

async function readJsonFile(filePath) {
  return JSON.parse(await readFile(filePath, 'utf8'))
}

async function readPageSnapshots() {
  let entries
  try {
    entries = await readdir(canvasPagesDir, { withFileTypes: true })
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }

  const snapshots = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const filePath = join(canvasPagesDir, entry.name, canvasFileName)
    try {
      const snapshot = await readJsonFile(filePath)
      if (isSnapshot(snapshot)) snapshots.push({ filePath, snapshot })
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  return snapshots
}

async function loadCanvasSnapshot() {
  const pageSnapshots = await readPageSnapshots()
  if (pageSnapshots.length > 0) {
    const [{ snapshot: firstSnapshot }] = pageSnapshots
    const mergedSnapshot = {
      schema: firstSnapshot.schema,
      store: {}
    }

    for (const { snapshot } of pageSnapshots) {
      Object.assign(mergedSnapshot.store, snapshot.store)
    }
    return {
      snapshot: normalizeCanvasSnapshotForTldraw(mergedSnapshot),
      path: canvasPagesDir,
      storage: 'per-page'
    }
  }

  try {
    return {
      snapshot: normalizeCanvasSnapshotForTldraw(await readJsonFile(canvasFile)),
      path: canvasFile,
      storage: 'legacy-single-file'
    }
  } catch (error) {
    if (error.code === 'ENOENT') {
      return { snapshot: null, path: canvasPagesDir, storage: 'empty' }
    }
    throw error
  }
}

async function writeJsonAtomic(filePath, payload) {
  await mkdir(dirname(filePath), { recursive: true })
  const tempFile = `${filePath}.${process.pid}.tmp`
  await writeFile(tempFile, `${JSON.stringify(payload, null, 2)}\n`)
  await rename(tempFile, filePath)
}

async function removeStalePageDirs(currentPageIds) {
  let entries
  try {
    entries = await readdir(canvasPagesDir, { withFileTypes: true })
  } catch (error) {
    if (error.code === 'ENOENT') return
    throw error
  }

  const currentDirNames = new Set([...currentPageIds].map(pageDirName))
  await Promise.all(
    entries
      .filter((entry) => entry.isDirectory() && !currentDirNames.has(entry.name))
      .map((entry) => rm(join(canvasPagesDir, entry.name), { recursive: true, force: true }))
  )
}

async function saveCanvasSnapshot(snapshot) {
  snapshot = normalizeCanvasSnapshotForTldraw(snapshot)
  const pages = getPageRecords(snapshot)
  if (pages.length === 0) {
    await writeJsonAtomic(canvasFile, snapshot)
    return { storage: 'legacy-single-file', paths: [canvasFile] }
  }

  const currentPageIds = new Set(pages.map((page) => page.id))
  await removeStalePageDirs(currentPageIds)

  const paths = []
  for (const page of pages) {
    const filePath = pageFilePath(page.id)
    const pageSnapshot = await localizePageAssets(snapshotForPage(snapshot, page), page.id)
    await writeJsonAtomic(filePath, pageSnapshot)
    paths.push(filePath)
  }

  const manifest = {
    version: 1,
    source: 'cowart',
    pages: pages.map((page) => ({
      id: page.id,
      name: page.name,
      index: page.index,
      path: relative(canvasDir, pageFilePath(page.id))
    }))
  }
  await writeJsonAtomic(pagesManifestFile, manifest)

  return { storage: 'per-page', paths }
}

async function serveCanvasAsset(req, res, next) {
  const url = new URL(req.url, 'http://127.0.0.1')
  if (!url.pathname.startsWith(globalAssetsRoute) && !url.pathname.startsWith(pageAssetsRoute)) {
    next()
    return
  }

  const filePath = localAssetFilePathFromUrl(url.pathname)
  if (!filePath) {
    res.statusCode = 403
    res.end('Forbidden')
    return
  }

  try {
    const fileStat = await stat(filePath)
    if (!fileStat.isFile()) {
      res.statusCode = 404
      res.end('Not found')
      return
    }
    res.statusCode = 200
    res.setHeader('content-type', mimeTypes.get(extname(filePath).toLowerCase()) ?? 'application/octet-stream')
    res.setHeader('content-length', String(fileStat.size))
    res.setHeader('cache-control', 'no-cache')
    createReadStream(filePath).pipe(res)
  } catch (error) {
    if (error.code === 'ENOENT') {
      res.statusCode = 404
      res.end('Not found')
      return
    }
    next(error)
  }
}

function canvasStoragePlugin() {
  return {
    name: 'cowart-canvas-storage',
    configureServer(server) {
      server.middlewares.use(serveCanvasAsset)

      server.middlewares.use('/api/canvas-events', (req, res) => {
        if (req.method !== 'GET') {
          res.statusCode = 405
          res.setHeader('allow', 'GET')
          res.end()
          return
        }

        res.statusCode = 200
        res.setHeader('content-type', 'text/event-stream')
        res.setHeader('cache-control', 'no-cache, no-transform')
        res.setHeader('connection', 'keep-alive')
        res.setHeader('x-accel-buffering', 'no')
        res.write(`: connected\n\n`)

        canvasEventClients.add(res)
        const heartbeat = setInterval(() => {
          res.write(`: heartbeat ${Date.now()}\n\n`)
        }, 25000)

        req.on('close', () => {
          clearInterval(heartbeat)
          canvasEventClients.delete(res)
        })
      })

      server.middlewares.use('/api/selection', async (req, res) => {
        try {
          if (req.method === 'GET') {
            try {
              sendJson(res, 200, {
                selection: await readJsonFile(selectionFile),
                path: selectionFile
              })
            } catch (error) {
              if (error.code === 'ENOENT') {
                sendJson(res, 200, {
                  selection: { selectedShapes: [], updatedAt: null },
                  path: selectionFile
                })
                return
              }
              throw error
            }
            return
          }

          if (req.method === 'PUT') {
            const body = await readRequestBody(req)
            const selection = JSON.parse(body)
            if (!isSelectionState(selection)) {
              sendJson(res, 400, { error: 'Expected a Cowart selection state.' })
              return
            }

            await writeJsonAtomic(selectionFile, selection)
            sendJson(res, 200, { ok: true, path: selectionFile })
            return
          }

          res.statusCode = 405
          res.setHeader('allow', 'GET, PUT')
          res.end()
        } catch (error) {
          sendJson(res, 500, { error: error.message })
        }
      })

      server.middlewares.use('/api/view-state', async (req, res) => {
        try {
          if (req.method === 'GET') {
            try {
              sendJson(res, 200, {
                viewState: await readJsonFile(viewStateFile),
                path: viewStateFile
              })
            } catch (error) {
              if (error.code === 'ENOENT') {
                sendJson(res, 200, {
                  viewState: {
                    version: 1,
                    currentPageId: null,
                    camera: { x: 0, y: 0, z: 1 },
                    updatedAt: null
                  },
                  path: viewStateFile
                })
                return
              }
              throw error
            }
            return
          }

          if (req.method === 'PUT') {
            const body = await readRequestBody(req)
            const viewState = JSON.parse(body)
            if (!isViewState(viewState)) {
              sendJson(res, 400, { error: 'Expected a Cowart view state.' })
              return
            }

            await writeJsonAtomic(viewStateFile, viewState)
            sendJson(res, 200, { ok: true, path: viewStateFile })
            return
          }

          res.statusCode = 405
          res.setHeader('allow', 'GET, PUT')
          res.end()
        } catch (error) {
          sendJson(res, 500, { error: error.message })
        }
      })

      server.middlewares.use('/api/generation-events', async (req, res) => {
        if (req.method !== 'GET') {
          res.statusCode = 405
          res.setHeader('allow', 'GET')
          res.end()
          return
        }

        res.statusCode = 200
        res.setHeader('content-type', 'text/event-stream')
        res.setHeader('cache-control', 'no-cache, no-transform')
        res.setHeader('connection', 'keep-alive')
        res.setHeader('x-accel-buffering', 'no')
        res.write(`: connected\n\n`)

        generationEventClients.add(res)
        try {
          sendGenerationEvent(res, {
            version: ++generationEventVersion,
            updatedAt: new Date().toISOString(),
            request: await readGenerationRequestState()
          })
        } catch (error) {
          sendGenerationEvent(res, {
            version: ++generationEventVersion,
            updatedAt: new Date().toISOString(),
            request: null,
            ...(error.code === 'ENOENT' ? {} : { error: error.message })
          })
        }

        const heartbeat = setInterval(() => {
          res.write(`: heartbeat ${Date.now()}\n\n`)
        }, 25000)

        req.on('close', () => {
          clearInterval(heartbeat)
          generationEventClients.delete(res)
        })
      })

      server.middlewares.use('/api/generation-request/claim', async (req, res) => {
        try {
          if (req.method !== 'POST') {
            res.statusCode = 405
            res.setHeader('allow', 'POST')
            res.end()
            return
          }

          const body = await readRequestBody(req)
          const claim = body ? JSON.parse(body) : {}
          const existingRequest = await readGenerationRequestStateOrNull()
          if (!existingRequest || existingRequest.status !== 'pending') {
            sendJson(res, 200, {
              claimed: false,
              reason: existingRequest ? `Request is ${existingRequest.status}.` : 'No pending request.',
              request: existingRequest,
              path: generationRequestFile
            })
            return
          }

          const now = new Date().toISOString()
          const savedRequest = normalizeGenerationRequestForSave(
            {
              ...existingRequest,
              status: 'running',
              stage: 'claimed',
              progressMessage:
                nonEmptyString(claim.progressMessage) || 'Codex claimed the request and is preparing imagegen',
              claimedAt: now,
              startedAt: nonEmptyString(existingRequest.startedAt) || now,
              executor: nonEmptyString(claim.executor) || 'codex',
              executorRunId: nonEmptyString(claim.executorRunId) || createGenerationRequestId()
            },
            existingRequest
          )

          await writeJsonAtomic(generationRequestFile, savedRequest)
          sendJson(res, 200, { claimed: true, path: generationRequestFile, request: savedRequest })
          broadcastGenerationRequestChanged(savedRequest)
        } catch (error) {
          sendJson(res, 500, { error: error.message })
        }
      })

      server.middlewares.use('/api/generation-request', async (req, res) => {
        try {
          if (req.method === 'GET') {
            sendJson(res, 200, {
              request: await readGenerationRequestStateOrNull(),
              path: generationRequestFile
            })
            return
          }

          if (req.method === 'PUT') {
            const body = await readRequestBody(req)
            const request = JSON.parse(body)
            if (!isGenerationRequestState(request)) {
              sendJson(res, 400, { error: 'Expected a Cowart image generation request.' })
              return
            }

            const existingRequest = await readGenerationRequestStateOrNull()
            const savedRequest = normalizeGenerationRequestForSave(request, existingRequest)
            const isNewPendingRequest = savedRequest.status === 'pending'
            const isSameRequest =
              existingRequest &&
              (existingRequest.requestId === savedRequest.requestId ||
                (existingRequest.fingerprint && existingRequest.fingerprint === savedRequest.fingerprint))

            if (isNewPendingRequest && isActiveGenerationRequest(existingRequest) && !isSameRequest) {
              sendJson(res, 409, {
                error: 'A Cowart image generation request is already active.',
                activeRequest: existingRequest,
                path: generationRequestFile
              })
              return
            }

            if (isNewPendingRequest && isActiveGenerationRequest(existingRequest) && isSameRequest) {
              sendJson(res, 200, {
                ok: true,
                duplicate: true,
                path: generationRequestFile,
                request: existingRequest
              })
              return
            }

            await writeJsonAtomic(generationRequestFile, savedRequest)
            sendJson(res, 200, { ok: true, path: generationRequestFile, request: savedRequest })
            broadcastGenerationRequestChanged(savedRequest)
            return
          }

          if (req.method === 'DELETE') {
            await rm(generationRequestFile, { force: true })
            sendJson(res, 200, { ok: true, path: generationRequestFile })
            broadcastGenerationRequestChanged(null)
            return
          }

          res.statusCode = 405
          res.setHeader('allow', 'GET, PUT, DELETE')
          res.end()
        } catch (error) {
          sendJson(res, 500, { error: error.message })
        }
      })

      server.middlewares.use('/api/canvas', async (req, res) => {
        try {
          if (req.method === 'GET') {
            const result = await loadCanvasSnapshot()
            sendJson(res, 200, result)
            return
          }

          if (req.method === 'PUT') {
            const body = await readRequestBody(req)
            const snapshot = JSON.parse(body)
            if (!snapshot || typeof snapshot !== 'object' || !snapshot.store || !snapshot.schema) {
              sendJson(res, 400, { error: 'Expected a tldraw store snapshot.' })
              return
            }

            const result = await saveCanvasSnapshot(snapshot)
            sendJson(res, 200, { ok: true, ...result })
            broadcastCanvasChanged(result)
            return
          }

          res.statusCode = 405
          res.setHeader('allow', 'GET, PUT')
          res.end()
        } catch (error) {
          sendJson(res, 500, { error: error.message })
        }
      })
    }
  }
}

export default defineConfig({
  plugins: [react(), canvasStoragePlugin()],
  server: {
    host: '127.0.0.1',
    port: 43217
  }
})
