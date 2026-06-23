import {
  ArrowDownToolbarItem,
  ArrowLeftToolbarItem,
  ArrowRightToolbarItem,
  ArrowToolbarItem,
  ArrowUpToolbarItem,
  AssetToolbarItem,
  CheckBoxToolbarItem,
  CloudToolbarItem,
  DefaultToolbar,
  DefaultColorStyle,
  DiamondToolbarItem,
  DrawToolbarItem,
  EllipseToolbarItem,
  EraserToolbarItem,
  FrameToolbarItem,
  HandToolbarItem,
  HeartToolbarItem,
  HexagonToolbarItem,
  HighlightToolbarItem,
  LaserToolbarItem,
  LineToolbarItem,
  NoteToolbarItem,
  OvalToolbarItem,
  RectangleToolbarItem,
  RhombusToolbarItem,
  SelectToolbarItem,
  StateNode,
  StarToolbarItem,
  TextToolbarItem,
  Tldraw,
  TldrawUiMenuToolItem,
  TriangleToolbarItem,
  XBoxToolbarItem,
  createShapeId,
  onDragFromToolbarToCreateShape,
  startEditingShapeWithRichText,
  toRichText,
  useEditor,
  useValue
} from 'tldraw'
import { AllSelection } from '@tiptap/pm/state'
import 'tldraw/tldraw.css'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import annotationToolIconRaw from './assets/tool-comment.svg?raw'

const CANVAS_ENDPOINT = '/api/canvas'
const CANVAS_EVENTS_ENDPOINT = '/api/canvas-events'
const GENERATION_REQUEST_ENDPOINT = '/api/generation-request'
const GENERATION_EVENTS_ENDPOINT = '/api/generation-events'
const SELECTION_ENDPOINT = '/api/selection'
const VIEW_STATE_ENDPOINT = '/api/view-state'
const SELECTION_STATE_ELEMENT_ID = 'cowart-selection-state'
const AI_IMAGE_TOOL_ID = 'ai-image'
const AI_IMAGE_HOLDER_LABEL = 'AI 图片'
const AI_IMAGE_HOLDER_DEFAULT_W = 320
const AI_IMAGE_HOLDER_DEFAULT_H = 220
const AI_PROMPT_TOOL_LABEL = 'AI \u751f\u56fe'
const AI_PROMPT_PLACEHOLDER = '\u8f93\u5165\u63d0\u793a\u8bcd...'
const AI_PROMPT_EMPTY_ERROR = '\u8bf7\u8f93\u5165\u63d0\u793a\u8bcd'
const AI_PROMPT_SOURCE_REQUIRED_ERROR = '\u8bf7\u5148\u9009\u4e2d\u9700\u8981\u4fee\u6539\u6216\u62a0\u56fe\u7684\u56fe\u7247'
const AI_PROMPT_REFERENCE_REQUIRED_ERROR = '\u8bf7\u5148\u9009\u4e2d\u53c2\u8003\u56fe'
const AI_PROMPT_DISPATCHING_STATUS = '\u6b63\u5728\u901a\u77e5 Codex...'
const AI_PROMPT_READY_STATUS = '\u8bf7\u6c42\u5df2\u63d0\u4ea4\uff0c\u7b49\u5f85\u4f60\u5728 Codex \u4e2d\u786e\u8ba4\u6267\u884c'
const AI_PROMPT_CANCELLED_STATUS = '\u5df2\u505c\u6b62\u5f53\u524d AI \u751f\u56fe\u72b6\u6001'
const AI_PROMPT_PENDING_NAME = 'AI \u56fe\u7247 \u00b7 \u5f85\u751f\u6210'
const GENERATION_STATUS_LABELS = {
  pending: '\u5f85\u786e\u8ba4',
  running: '\u751f\u6210\u4e2d',
  inserting: '\u5199\u5165\u753b\u5e03',
  done: '\u5df2\u5b8c\u6210',
  error: '\u5931\u8d25'
}
const GENERATION_STATUS_MESSAGES = {
  pending: '\u8bf7\u6c42\u5df2\u63d0\u4ea4\uff0c\u7b49\u5f85\u4f60\u5728 Codex \u4e2d\u786e\u8ba4\u6267\u884c',
  running: 'Codex \u6b63\u5728\u8c03\u7528 imagegen',
  inserting: '\u6b63\u5728\u63d2\u56de\u753b\u5e03',
  done: '\u56fe\u50cf\u5df2\u751f\u6210\u5230\u753b\u5e03',
  error: '\u751f\u6210\u5931\u8d25'
}
const GENERATION_DONE_VISIBLE_MS = 45000
const GENERATION_FAST_POLL_MS = 1500
const GENERATION_SSE_POLL_MS = 8000
const GENERATION_BUSY_STATUSES = new Set(['running', 'inserting'])
const PROMPT_MODE_OPTIONS = [
  { value: 'generate', label: '\u751f\u6210\u65b0\u56fe' },
  { value: 'edit-selected', label: '\u4fee\u6539\u9009\u4e2d\u56fe' },
  { value: 'cutout', label: '\u62a0\u56fe' },
  { value: 'three-view', label: '\u4e09\u89c6\u56fe' }
]
const REFERENCE_SOURCE_OPTIONS = [
  { value: 'none', label: '\u65e0\u53c2\u8003' },
  { value: 'selected', label: '\u9009\u4e2d\u56fe' },
  { value: 'annotated', label: '\u6807\u6ce8\u56fe' }
]
const REFERENCE_INTENT_OPTIONS = [
  { value: 'local-replace', label: '\u5c40\u90e8\u66ff\u6362' },
  { value: 'composition', label: '\u6784\u56fe\u59ff\u6001' },
  { value: 'style', label: '\u98ce\u683c\u6750\u8d28' },
  { value: 'identity', label: '\u4e3b\u4f53\u4e00\u81f4' }
]
const QUALITY_OPTIONS = [
  { value: 'standard', label: '\u6807\u51c6', detail: 'balanced' },
  { value: 'high', label: '\u9ad8\u6e05', detail: 'high detail' },
  { value: '2k', label: '2K \u8d85\u6e05', detail: '2K ultra high detail' },
  { value: '4k', label: '4K \u8d85\u6e05', detail: '4K ultra high detail' },
  { value: 'draft', label: '\u8349\u56fe', detail: 'fast draft' }
]
const SIZE_PRESET_OPTIONS = [
  { value: 'holder', label: '\u5339\u914d\u753b\u5e03\u9009\u533a' },
  { value: 'a4', label: 'A4' },
  { value: 'a3', label: 'A3' },
  { value: 'a2', label: 'A2' },
  { value: '4:3', label: '4:3' },
  { value: '16:9', label: '16:9' },
  { value: '21:9', label: '21:9' },
  { value: '3:2', label: '3:2' },
  { value: '1:1', label: '1:1' },
  { value: 'custom', label: '\u81ea\u5b9a\u4e49' }
]
const ORIENTATION_OPTIONS = [
  { value: 'landscape', label: '\u6a2a\u7248' },
  { value: 'portrait', label: '\u7ad6\u7248' }
]
const OUTPUT_FORMAT_OPTIONS = [
  { value: 'png', label: 'PNG' },
  { value: 'jpg', label: 'JPG' }
]
const BACKGROUND_OPTIONS = [
  { value: 'keep', label: '\u4fdd\u6301\u80cc\u666f' },
  { value: 'white', label: '\u767d\u5e95' },
  { value: 'transparent', label: '\u900f\u660e\u5e95' },
  { value: 'subject', label: '\u4eba\u7269/\u4e3b\u4f53\u62a0\u51fa' }
]
const PAPER_RATIOS = {
  a2: 594 / 420,
  a3: 420 / 297,
  a4: 297 / 210
}
const ASPECT_RATIOS = {
  '1:1': 1,
  '4:3': 4 / 3,
  '16:9': 16 / 9,
  '21:9': 21 / 9,
  '3:2': 3 / 2
}
const ANNOTATION_TOOL_ID = 'cowart-annotation'
const ANNOTATION_TOOL_LABEL = '标注'
const ANNOTATION_DIALOG_EVENT = 'cowart:annotation-dialog'
const ANNOTATION_MODE_STORAGE_KEY = 'cowart-annotation-mode'
const ANNOTATION_STROKE_STORAGE_KEY = 'cowart-annotation-stroke-size'
const ANNOTATION_MODE_OPTIONS = [
  { value: 'note', label: '\u5907\u6ce8', title: '\u753b\u7bad\u5934\u5e76\u8f93\u5165\u5907\u6ce8' },
  { value: 'reference', label: '\u53c2\u8003\u56fe', title: '\u5c06\u9009\u4e2d\u56fe\u7247\u6807\u4e3a\u751f\u56fe\u53c2\u8003' },
  { value: 'replace-box', label: '\u6846\u9009\u66ff\u6362', title: '\u6846\u9009\u9700\u8981\u5c40\u90e8\u66ff\u6362\u7684\u533a\u57df' }
]
const ANNOTATION_STROKE_OPTIONS = [
  { value: 's', label: '\u7ec6', title: '\u7ec6\u753b\u7b14' },
  { value: 'm', label: '\u4e2d', title: '\u4e2d\u7b49\u753b\u7b14' },
  { value: 'l', label: '\u7c97', title: '\u7c97\u753b\u7b14' },
  { value: 'xl', label: '\u7279\u7c97', title: '\u7279\u7c97\u753b\u7b14' }
]
const ANNOTATION_DEFAULT_COLOR = 'red'
const ANNOTATION_MIN_LENGTH = 8
const ANNOTATION_BEND_RATIO = 0.12
const ANNOTATION_MIN_BEND = 16
const ANNOTATION_MAX_BEND = 48
const ANNOTATION_LABEL_POSITION = 0
const ANNOTATION_SELECT_TEXT_MAX_ATTEMPTS = 8
const ANNOTATION_SELECT_TEXT_SETTLE_ATTEMPTS = 4
const PROMPT_PANEL_DRAG_MARGIN = 8
const annotationToolIconSvg = annotationToolIconRaw.replaceAll('black', 'currentColor')
const annotationToolIcon = (
  <div
    className="cowart-annotation-tool-icon"
    dangerouslySetInnerHTML={{ __html: annotationToolIconSvg }}
  />
)
let cowartAnnotationMode = 'note'
let cowartAnnotationStrokeSize = 'm'

function getCowartAnnotationMode() {
  return cowartAnnotationMode
}

function getCowartAnnotationStrokeSize() {
  return cowartAnnotationStrokeSize
}

function setCowartAnnotationMode(mode) {
  cowartAnnotationMode = ANNOTATION_MODE_OPTIONS.some((option) => option.value === mode) ? mode : 'note'
  try {
    window.localStorage?.setItem(ANNOTATION_MODE_STORAGE_KEY, cowartAnnotationMode)
  } catch {
    // localStorage may be unavailable in embedded contexts.
  }
  return cowartAnnotationMode
}

function setCowartAnnotationStrokeSize(size) {
  cowartAnnotationStrokeSize = ANNOTATION_STROKE_OPTIONS.some((option) => option.value === size)
    ? size
    : 'm'
  try {
    window.localStorage?.setItem(ANNOTATION_STROKE_STORAGE_KEY, cowartAnnotationStrokeSize)
  } catch {
    // localStorage may be unavailable in embedded contexts.
  }
  return cowartAnnotationStrokeSize
}

function getInitialCowartAnnotationMode() {
  try {
    return setCowartAnnotationMode(window.localStorage?.getItem(ANNOTATION_MODE_STORAGE_KEY) || 'note')
  } catch {
    return setCowartAnnotationMode('note')
  }
}

function getInitialCowartAnnotationStrokeSize() {
  try {
    return setCowartAnnotationStrokeSize(
      window.localStorage?.getItem(ANNOTATION_STROKE_STORAGE_KEY) || 'm'
    )
  } catch {
    return setCowartAnnotationStrokeSize('m')
  }
}

function clampPromptPanelPosition(x, y, width, height) {
  if (typeof window === 'undefined') return { x, y }

  const maxX = Math.max(PROMPT_PANEL_DRAG_MARGIN, window.innerWidth - width - PROMPT_PANEL_DRAG_MARGIN)
  const maxY = Math.max(PROMPT_PANEL_DRAG_MARGIN, window.innerHeight - height - PROMPT_PANEL_DRAG_MARGIN)

  return {
    x: Math.min(Math.max(x, PROMPT_PANEL_DRAG_MARGIN), maxX),
    y: Math.min(Math.max(y, PROMPT_PANEL_DRAG_MARGIN), maxY)
  }
}

function isCanvasSnapshot(value) {
  return value && typeof value === 'object' && value.store && value.schema
}

function normalizeCanvasSnapshotForTldraw(snapshot) {
  if (!isCanvasSnapshot(snapshot)) return snapshot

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
      nextProps.crop !== props.crop ||
      nextProps.flipX !== props.flipX ||
      nextProps.flipY !== props.flipY ||
      nextProps.altText !== props.altText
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

function recordsAreEqual(left, right) {
  return JSON.stringify(left) === JSON.stringify(right)
}

function storeChangedSinceSnapshot(editor, baselineStore) {
  const currentStore = editor.store.getStoreSnapshot().store
  const baselineIds = new Set(Object.keys(baselineStore))

  for (const [id, baselineRecord] of Object.entries(baselineStore)) {
    const currentRecord = currentStore[id]
    if (!currentRecord) return true
    if (!recordsAreEqual(currentRecord, baselineRecord)) return true
  }

  for (const id of Object.keys(currentStore)) {
    if (!baselineIds.has(id)) return true
  }

  return false
}

function applyRemoteCanvasSnapshot(editor, snapshot, { preserveLocalChanges = false } = {}) {
  if (!isCanvasSnapshot(snapshot)) return []

  const migratedSnapshot = editor.store.migrateSnapshot(normalizeCanvasSnapshotForTldraw(snapshot))
  const recordsToPut = Object.values(migratedSnapshot.store).filter((record) => {
    const localRecord = editor.store.get(record.id)
    if (!localRecord) return true
    if (preserveLocalChanges) return false
    return !recordsAreEqual(localRecord, record)
  })

  if (recordsToPut.length === 0) return []

  editor.store.mergeRemoteChanges(() => {
    editor.store.put(recordsToPut)
  })

  return recordsToPut
}

function getRemoteInsertedImageIds(records) {
  return records
    .filter(
      (record) =>
        record?.typeName === 'shape' &&
        record.type === 'image' &&
        (record.meta?.cowartGeneratedFromFastAnnotationImagegen ||
          record.meta?.cowartGeneratedFromPromptPanel)
    )
    .map((record) => record.id)
}

function getAiImageHolderMeta() {
  return {
    cowartAiImageHolder: true,
    cowartAiImageHolderVersion: 1
  }
}

function createAiImageHolderShape(editor, id, shapeOverrides = {}) {
  const scale = editor.getResizeScaleFactor()
  const { meta, props, ...shapeRecordOverrides } = shapeOverrides
  const { scale: _scale, ...frameProps } = props ?? {}

  return editor.createShape({
    ...shapeRecordOverrides,
    id,
    type: 'frame',
    meta: {
      ...getAiImageHolderMeta(),
      ...meta
    },
    props: {
      w: AI_IMAGE_HOLDER_DEFAULT_W * scale,
      h: AI_IMAGE_HOLDER_DEFAULT_H * scale,
      name: AI_IMAGE_HOLDER_LABEL,
      color: 'blue',
      ...frameProps
    }
  })
}

function createAiImageHolderAtViewportCenter(editor) {
  const scale = editor.getResizeScaleFactor()
  const w = AI_IMAGE_HOLDER_DEFAULT_W * scale
  const h = AI_IMAGE_HOLDER_DEFAULT_H * scale
  const center = editor.getViewportPageBounds().center
  const id = createShapeId()

  createAiImageHolderShape(editor, id, {
    x: center.x - w / 2,
    y: center.y - h / 2,
    props: { w, h }
  })
  editor.select(id)
  editor.setCurrentTool('select.idle')
  return id
}

function getSelectedAiImageHolder(editor) {
  return editor
    .getSelectedShapes()
    .find((shape) => shape?.meta?.cowartAiImageHolder === true && shape.type === 'frame')
}

function getSelectedImageShape(editor) {
  return editor.getSelectedShapes().find((shape) => shape?.type === 'image')
}

function getRequestReferenceShape(editor, config) {
  if (config.referenceSource !== 'selected') return null
  return getSelectedImageShape(editor) ?? null
}

function getImageAsset(editor, shape) {
  const assetId = shape?.props?.assetId
  return assetId ? editor.getAsset(assetId) : null
}

function getImagePreviewData(editor, shape) {
  const asset = getImageAsset(editor, shape)
  const src = asset?.props?.src
  if (!shape || !asset || typeof src !== 'string' || !src) return null
  return {
    shapeId: shape.id,
    src,
    name: asset.props?.name || shape.props?.altText || shape.id,
    width: asset.props?.w ?? shape.props?.w ?? null,
    height: asset.props?.h ?? shape.props?.h ?? null
  }
}

function getCurrentPageImageReferences(editor, excludedShapeId = null) {
  if (!editor) return []
  return editor
    .getCurrentPageShapesSorted()
    .filter((shape) => shape?.type === 'image' && shape.id !== excludedShapeId)
    .map((shape) => getImagePreviewData(editor, shape))
    .filter(Boolean)
}

function getSelectedImageShapes(editor) {
  return editor.getSelectedShapes().filter((shape) => shape?.type === 'image')
}

function markSelectedImagesAsAnnotationReferences(editor) {
  const images = getSelectedImageShapes(editor)
  if (images.length === 0) return 0

  const markedAt = new Date().toISOString()
  editor.updateShapes(
    images.map((shape) => ({
      id: shape.id,
      type: 'image',
      meta: {
        ...(shape.meta ?? {}),
        cowartAnnotationReferenceImage: true,
        cowartAnnotationRole: 'local-reference',
        cowartAnnotationReferenceMarkedAt: markedAt
      }
    }))
  )
  editor.select(...images.map((shape) => shape.id))
  editor.setCurrentTool('select.idle')
  return images.length
}

function markImageShapeAsAnnotationReference(editor, shapeId) {
  const shape = editor?.getShape(shapeId)
  if (!shape || shape.type !== 'image') return null

  editor.updateShapes([
    {
      id: shape.id,
      type: 'image',
      meta: {
        ...(shape.meta ?? {}),
        cowartAnnotationReferenceImage: true,
        cowartAnnotationRole: 'local-reference',
        cowartAnnotationReferenceMarkedAt: new Date().toISOString()
      }
    }
  ])
  return editor.getShape(shape.id)
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(reader.error || new Error('Failed to read image file.'))
    reader.readAsDataURL(file)
  })
}

function readImageDimensionsFromFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(url)
      resolve({ w: image.naturalWidth || image.width || 1, h: image.naturalHeight || image.height || 1 })
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Could not read uploaded image dimensions.'))
    }
    image.src = url
  })
}

function safeAssetIdPart(value) {
  return String(value || 'reference')
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'reference'
}

async function createUploadedAnnotationReference(editor, file, anchorShapeId) {
  if (!file || !file.type?.startsWith('image/')) {
    throw new Error('\u8bf7\u4e0a\u4f20\u56fe\u7247\u6587\u4ef6')
  }

  const [src, dimensions] = await Promise.all([
    readFileAsDataUrl(file),
    readImageDimensionsFromFile(file)
  ])
  const assetSeed = `${safeAssetIdPart(file.name)}-${Date.now().toString(36)}`
  const assetId = `asset:cowart-ref-${assetSeed}`
  const shapeId = createShapeId()
  const anchorBounds = anchorShapeId ? editor.getShapePageBounds(anchorShapeId) : null
  const viewportCenter = editor.getViewportPageBounds().center
  const maxDisplayEdge = 220
  const scale = Math.min(1, maxDisplayEdge / Math.max(dimensions.w, dimensions.h))
  const displayWidth = Math.max(80, Math.round(dimensions.w * scale))
  const displayHeight = Math.max(80, Math.round(dimensions.h * scale))
  const x = anchorBounds ? anchorBounds.x + anchorBounds.w + 28 : viewportCenter.x - displayWidth / 2
  const y = anchorBounds ? anchorBounds.y : viewportCenter.y - displayHeight / 2
  const markedAt = new Date().toISOString()

  editor.createAssets([
    {
      id: assetId,
      typeName: 'asset',
      type: 'image',
      props: {
        name: file.name || 'annotation-reference.png',
        src,
        w: dimensions.w,
        h: dimensions.h,
        fileSize: file.size,
        mimeType: file.type || 'image/png',
        isAnimated: false
      },
      meta: {
        cowartAnnotationReferenceImage: true,
        cowartAnnotationReferenceMarkedAt: markedAt
      }
    }
  ])
  editor.createShapes([
    {
      id: shapeId,
      type: 'image',
      x,
      y,
      meta: {
        cowartAnnotationReferenceImage: true,
        cowartAnnotationRole: 'local-reference',
        cowartAnnotationReferenceMarkedAt: markedAt
      },
      props: {
        w: displayWidth,
        h: displayHeight,
        assetId,
        playing: true,
        url: '',
        crop: null,
        flipX: false,
        flipY: false,
        altText: '\u6807\u6ce8\u53c2\u8003\u56fe'
      }
    }
  ])
  editor.select(shapeId)
  return editor.getShape(shapeId)
}

function getSelectedGroupImageShapes(editor) {
  const images = []
  for (const shape of editor.getSelectedShapes()) {
    if (shape?.type === 'image') {
      images.push(shape)
      continue
    }
    if (shape?.type !== 'group') continue
    for (const childId of editor.getSortedChildIdsForParent(shape.id)) {
      const child = editor.getShape(childId)
      if (child?.type === 'image') images.push(child)
    }
  }
  return images
}

function getImageGroupParent(editor, shape) {
  const parent = shape?.parentId ? editor.getShape(shape.parentId) : null
  return parent?.type === 'group' ? parent : null
}

function getGroupedImageSiblings(editor, shape) {
  const group = getImageGroupParent(editor, shape)
  if (!group) return []
  return editor
    .getSortedChildIdsForParent(group.id)
    .map((id) => editor.getShape(id))
    .filter((child) => child?.type === 'image')
}

function isSourceImageMode(mode) {
  return ['edit-selected', 'cutout'].includes(mode)
}

function promptAllowsAnnotationFallback(prompt) {
  return /\u6807\u6ce8|\u6279\u6ce8|\u6ce8\u91ca|\u7bad\u5934|annotation|annotated|markup/i.test(prompt)
}

function getGenerationStatusKey(request) {
  const status = request?.status
  return status && GENERATION_STATUS_LABELS[status] ? status : 'pending'
}

function getGenerationStatusLabel(request) {
  return GENERATION_STATUS_LABELS[getGenerationStatusKey(request)]
}

function getGenerationStatusMessage(request) {
  return request?.progressMessage || request?.errorMessage || GENERATION_STATUS_MESSAGES[getGenerationStatusKey(request)]
}

function shouldShowGenerationRequest(request) {
  if (!request) return false
  if (getGenerationStatusKey(request) !== 'done') return true
  const completedAt = Date.parse(request.completedAt || request.updatedAt || '')
  if (!Number.isFinite(completedAt)) return true
  return Date.now() - completedAt < GENERATION_DONE_VISIBLE_MS
}

function visibleGenerationRequest(request) {
  return shouldShowGenerationRequest(request) ? request : null
}

function getGenerationStatusProgress(request) {
  if (typeof request?.progressValue === 'number' && Number.isFinite(request.progressValue)) {
    return Math.min(Math.max(request.progressValue, 0), 100)
  }

  switch (getGenerationStatusKey(request)) {
    case 'pending':
      return 18
    case 'running':
      return 58
    case 'inserting':
      return 82
    case 'done':
      return 100
    case 'error':
      return 100
    default:
      return 0
  }
}

function isGenerationBusy(request) {
  if (!request) return false
  return GENERATION_BUSY_STATUSES.has(getGenerationStatusKey(request))
}

function createGenerationRequestId() {
  return `cowart-imagegen-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function getGenerationFingerprint(payload) {
  return JSON.stringify({
    prompt: payload.prompt?.trim() ?? '',
    mode: payload.mode ?? null,
    quality: payload.quality ?? null,
    sizePreset: payload.sizePreset ?? null,
    orientation: payload.orientation ?? null,
    outputFormat: payload.outputFormat ?? null,
    backgroundMode: payload.backgroundMode ?? null,
    referenceSource: payload.referenceSource ?? null,
    referenceIntent: payload.referenceIntent ?? null,
    referenceShapeId: payload.referenceShapeId ?? null,
    sourceShapeId: payload.sourceShapeId ?? null,
    shapeId: payload.shapeId ?? null,
    pageId: payload.pageId ?? null,
    customWidth: payload.customWidth ?? null,
    customHeight: payload.customHeight ?? null
  })
}

function getGenerationElapsedSeconds(request) {
  const start = Date.parse(request?.startedAt || request?.claimedAt || request?.acceptedAt || request?.requestedAt || '')
  if (!Number.isFinite(start)) return null
  return Math.max(0, Math.round((Date.now() - start) / 1000))
}

function getGenerationStatusDetail(request) {
  if (!request) return ''
  const details = []
  const elapsed = getGenerationElapsedSeconds(request)
  if (elapsed !== null && getGenerationStatusKey(request) !== 'done') {
    details.push(`${elapsed}s`)
  }
  if (request.requestId) {
    details.push(request.requestId.slice(-8))
  }
  if (request.resultShapeId) {
    details.push(request.resultShapeId)
  }
  if (request.resultAssetFile) {
    details.push(request.resultAssetFile.split(/[\\/]/).pop())
  }
  return details.join(' · ')
}

function useGenerationRequestState(isActive = true) {
  const [generationRequest, setGenerationRequest] = useState(null)

  useEffect(() => {
    if (!isActive) {
      setGenerationRequest(null)
      return undefined
    }

    let isCancelled = false
    let eventSource = null

    async function refreshGenerationRequest() {
      try {
        const data = await readGenerationRequest()
        if (!isCancelled) {
          setGenerationRequest(visibleGenerationRequest(data.request))
        }
      } catch {
        if (!isCancelled) {
          setGenerationRequest(null)
        }
      }
    }

    refreshGenerationRequest()

    if (typeof window !== 'undefined' && 'EventSource' in window) {
      eventSource = new window.EventSource(GENERATION_EVENTS_ENDPOINT)
      eventSource.addEventListener('generation-request', (event) => {
        if (isCancelled) return
        try {
          const data = JSON.parse(event.data)
          setGenerationRequest(visibleGenerationRequest(data.request))
        } catch {
          refreshGenerationRequest()
        }
      })
      eventSource.onerror = () => {
        refreshGenerationRequest()
      }
    }

    const timer = window.setInterval(
      refreshGenerationRequest,
      eventSource ? GENERATION_SSE_POLL_MS : GENERATION_FAST_POLL_MS
    )
    return () => {
      isCancelled = true
      window.clearInterval(timer)
      eventSource?.close()
    }
  }, [isActive])

  return [generationRequest, setGenerationRequest]
}

function clampCanvasSize(value, fallback) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(Math.max(number, 80), 2400)
}

function getSizeFromPreset(config, fallbackSize) {
  const fallback = fallbackSize ?? { w: AI_IMAGE_HOLDER_DEFAULT_W, h: AI_IMAGE_HOLDER_DEFAULT_H }
  if (config.sizePreset === 'holder') return fallback
  if (config.sizePreset === 'custom') {
    return {
      w: clampCanvasSize(config.customWidth, fallback.w),
      h: clampCanvasSize(config.customHeight, fallback.h)
    }
  }

  const ratio = PAPER_RATIOS[config.sizePreset] ?? ASPECT_RATIOS[config.sizePreset] ?? 16 / 9
  const longEdge = PAPER_RATIOS[config.sizePreset] ? 640 : 640
  const landscape = config.orientation !== 'portrait'
  if (ratio === 1) return { w: 560, h: 560 }

  return landscape
    ? { w: longEdge, h: Math.round(longEdge / ratio) }
    : { w: Math.round(longEdge / ratio), h: longEdge }
}

function getRequestTarget(editor, config) {
  const selectedImage = getSelectedImageShape(editor)
  const selectedHolder = getSelectedAiImageHolder(editor)
  const referenceShape = getRequestReferenceShape(editor, config)
  const useSelectedImage = selectedImage && isSourceImageMode(config.mode)

  if (useSelectedImage) {
    return {
      targetShape: selectedImage,
      holderId: null,
      sourceShapeId: selectedImage.id,
      referenceShapeId: referenceShape?.id ?? null,
      displaySize: { w: selectedImage.props?.w ?? 512, h: selectedImage.props?.h ?? 512 }
    }
  }

  const holderId = selectedHolder?.id ?? createAiImageHolderAtViewportCenter(editor)
  const sourceShapeId = selectedImage && config.mode === 'three-view' ? selectedImage.id : null
  return {
    targetShape: editor.getShape(holderId),
    holderId,
    sourceShapeId,
    referenceShapeId: referenceShape?.id ?? null,
    displaySize: {
      w: editor.getShape(holderId)?.props?.w ?? AI_IMAGE_HOLDER_DEFAULT_W,
      h: editor.getShape(holderId)?.props?.h ?? AI_IMAGE_HOLDER_DEFAULT_H
    }
  }
}

function createOrUpdatePromptHolder(editor, config) {
  const prompt = config.prompt
  const target = getRequestTarget(editor, config)
  if (!target.holderId) {
    return { ...target, requestedAt: new Date().toISOString() }
  }

  const holderId = target.holderId
  const holder = editor.getShape(holderId)
  const requestedAt = new Date().toISOString()
  const nextSize = getSizeFromPreset(config, {
    w: holder?.props?.w ?? AI_IMAGE_HOLDER_DEFAULT_W,
    h: holder?.props?.h ?? AI_IMAGE_HOLDER_DEFAULT_H
  })

  editor.updateShapes([
    {
      id: holderId,
      type: 'frame',
      meta: {
        ...getAiImageHolderMeta(),
        ...(holder?.meta ?? {}),
        cowartImagePrompt: prompt,
        cowartImagePromptRequestedAt: requestedAt,
        cowartImagePromptStatus: 'pending',
        cowartImagePromptSource: 'canvas-prompt-tool',
        cowartImagePromptVersion: 1,
        cowartImagegenOptions: config,
        cowartReferenceImageOptions: {
          source: config.referenceSource,
          intent: config.referenceIntent,
          shapeId: target.referenceShapeId
        }
      },
      props: {
        name: AI_PROMPT_PENDING_NAME,
        w: nextSize.w,
        h: nextSize.h
      }
    }
  ])
  editor.select(holderId)
  editor.setCurrentTool('select.idle')

  return {
    ...target,
    targetShape: editor.getShape(holderId),
    displaySize: nextSize,
    requestedAt
  }
}

async function readGenerationRequest() {
  const response = await fetch(GENERATION_REQUEST_ENDPOINT)
  if (!response.ok) {
    throw new Error(`Failed to read generation request: ${response.status}`)
  }
  return response.json()
}

async function writeGenerationRequest(request) {
  const response = await fetch(GENERATION_REQUEST_ENDPOINT, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request)
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(
      data?.error ||
        data?.activeRequest?.progressMessage ||
        `Failed to save generation request: ${response.status}`
    )
  }
  return data
}

async function clearGenerationRequest() {
  const response = await fetch(GENERATION_REQUEST_ENDPOINT, { method: 'DELETE' })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(data?.error || `Failed to clear generation request: ${response.status}`)
  }
  return data
}

function resetPromptHolderStatus(editor, request) {
  const holderId = request?.shapeId || getSelectedAiImageHolder(editor)?.id
  const holder = holderId ? editor.getShape(holderId) : null
  if (!holder || holder.type !== 'frame' || holder.meta?.cowartAiImageHolder !== true) return

  editor.updateShapes([
    {
      id: holder.id,
      type: 'frame',
      meta: {
        ...(holder.meta ?? {}),
        cowartImagePromptStatus: 'idle',
        cowartImagePromptClearedAt: new Date().toISOString()
      },
      props: {
        name: AI_IMAGE_HOLDER_LABEL
      }
    }
  ])
}

async function submitPromptGenerationRequest(editor, config) {
  const selectedImage = getSelectedImageShape(editor)
  if (config.referenceSource === 'selected' && !selectedImage) {
    throw new Error(AI_PROMPT_REFERENCE_REQUIRED_ERROR)
  }

  if (
    isSourceImageMode(config.mode) &&
    !selectedImage &&
    config.referenceSource !== 'annotated' &&
    !promptAllowsAnnotationFallback(config.prompt)
  ) {
    throw new Error(AI_PROMPT_SOURCE_REQUIRED_ERROR)
  }

  const target = createOrUpdatePromptHolder(editor, config)
  const anchorShape = target.targetShape
  const now = new Date().toISOString()
  const requestId = createGenerationRequestId()
  const requestPayload = {
    version: 1,
    type: 'cowart-imagegen-prompt',
    requestId,
    prompt: config.prompt,
    mode: config.mode,
    quality: config.quality,
    sizePreset: config.sizePreset,
    orientation: config.orientation,
    outputFormat: config.outputFormat,
    backgroundMode: config.backgroundMode,
    referenceSource: config.referenceSource,
    referenceIntent: config.referenceIntent,
    referenceShapeId: target.referenceShapeId,
    customWidth: config.customWidth,
    customHeight: config.customHeight,
    pageId: editor.getCurrentPageId(),
    shapeId: anchorShape?.id ?? null,
    sourceShapeId: target.sourceShapeId,
    status: 'pending',
    progressValue: 18,
    progressMessage: GENERATION_STATUS_MESSAGES.pending,
    requestedAt: target.requestedAt,
    createdAt: now,
    source: 'canvas-prompt-tool',
    strictPrompt: true,
    codexInteraction: {
      immediateFeedback: true,
      requestedBy: 'cowart-prompt-panel',
      expectedExecutor: 'cowart-fast-annotated-imagegen',
      handoff: 'generation-request-file'
    },
    displayWidth: target.displaySize?.w ?? anchorShape?.props?.w ?? null,
    displayHeight: target.displaySize?.h ?? anchorShape?.props?.h ?? null
  }
  requestPayload.fingerprint = getGenerationFingerprint(requestPayload)

  return writeGenerationRequest(requestPayload)
}

function startEditingAnnotationArrowLabel(editor, arrowId) {
  const shape = editor.getShape(arrowId)
  if (!shape || !editor.canEditShape(shape)) {
    return
  }

  editor.select(arrowId)
  startEditingShapeWithRichText(editor, arrowId, { selectAll: true })
  pinAnnotationArrowLabelPosition(editor, arrowId)
  editor.getCurrentTool().setCurrentToolIdMask(ANNOTATION_TOOL_ID)
  selectAnnotationTextWhenReady(editor, arrowId)
}

function openCowartAnnotationDialog(editor, shapeId, kind = 'arrow') {
  editor.select(shapeId)
  editor.setCurrentTool('select.idle')
  window.dispatchEvent(
    new CustomEvent(ANNOTATION_DIALOG_EVENT, {
      detail: {
        shapeId,
        kind
      }
    })
  )
}

function pinAnnotationArrowLabelPosition(editor, arrowId, attempt = 0) {
  editor.timers.setTimeout(() => {
    const shape = editor.getShape(arrowId)
    if (!shape || shape.meta?.cowartAnnotationArrow !== true) return
    if (shape.props.labelPosition !== ANNOTATION_LABEL_POSITION) {
      editor.updateShapes([
        {
          id: arrowId,
          type: 'arrow',
          props: {
            labelPosition: ANNOTATION_LABEL_POSITION
          }
        }
      ])
    }

    if (attempt < 2 && editor.getEditingShapeId() === arrowId) {
      pinAnnotationArrowLabelPosition(editor, arrowId, attempt + 1)
    }
  }, 16)
}

function unlockGlobalToolLock(editor) {
  if (!editor.getInstanceState().isToolLocked) return
  editor.updateInstanceState({ isToolLocked: false })
}

function selectAnnotationTextWhenReady(editor, arrowId, attempt = 0) {
  editor.timers.setTimeout(() => {
    const editingShapeId = editor.getEditingShapeId()
    if (editingShapeId !== arrowId) return

    const textEditor = editor.getRichTextEditor()
    if (textEditor) {
      textEditor.view.focus()
      textEditor.view.dispatch(
        textEditor.state.tr.setSelection(new AllSelection(textEditor.state.doc)).scrollIntoView()
      )
    }

    const didSelectText = selectAnnotationTextRange(editor, arrowId)
    if (didSelectText && attempt >= ANNOTATION_SELECT_TEXT_SETTLE_ATTEMPTS) {
      return
    }

    if (attempt < ANNOTATION_SELECT_TEXT_MAX_ATTEMPTS) {
      selectAnnotationTextWhenReady(editor, arrowId, attempt + 1)
    }
  }, 16)
}

function selectAnnotationTextRange(editor, arrowId) {
  const doc = editor.getContainerDocument()
  const shapeElement = Array.from(doc.querySelectorAll('[data-shape-id]')).find(
    (element) => element.getAttribute('data-shape-id') === arrowId
  )
  const editable = shapeElement?.querySelector('[contenteditable="true"]')

  if (!editable || typeof editable.focus !== 'function') {
    return false
  }

  editable.focus()

  const textNodes = getTextNodes(editable)
  if (textNodes.length === 0) {
    return doc.activeElement === editable || editable.contains(doc.activeElement)
  }

  const range = doc.createRange()
  const firstTextNode = textNodes[0]
  const lastTextNode = textNodes[textNodes.length - 1]
  range.setStart(firstTextNode, 0)
  range.setEnd(lastTextNode, lastTextNode.textContent?.length ?? 0)

  const selection = doc.getSelection()
  if (!selection) return false

  selection.removeAllRanges()
  selection.addRange(range)
  doc.execCommand?.('selectAll')

  return selection.rangeCount > 0 && selection.toString() === editable.textContent
}

function getTextNodes(node, textNodes = []) {
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE && child.textContent) {
      textNodes.push(child)
    } else {
      getTextNodes(child, textNodes)
    }
  }

  return textNodes
}

function getDefaultAnnotationArrowBend(dx, dy, scale) {
  const length = Math.hypot(dx, dy)
  if (length === 0) return 0

  const bend = Math.min(
    Math.max(length * ANNOTATION_BEND_RATIO, ANNOTATION_MIN_BEND * scale),
    ANNOTATION_MAX_BEND * scale
  )

  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? -bend : bend
  }

  return bend
}

function getAnnotationColor(editor) {
  const color = editor.getStyleForNextShape(DefaultColorStyle)
  return color === DefaultColorStyle.defaultValue ? ANNOTATION_DEFAULT_COLOR : color
}

class CowartAnnotationTool extends StateNode {
  static id = ANNOTATION_TOOL_ID
  static initial = 'idle'

  static children() {
    return [CowartAnnotationIdle, CowartAnnotationPointing, CowartAnnotationBoxing]
  }

  onEnter() {
    unlockGlobalToolLock(this.editor)
  }
}

class CowartAnnotationIdle extends StateNode {
  static id = 'idle'

  onEnter() {
    this.editor.setCursor({ type: 'cross', rotation: 0 })
  }

  onPointerDown(info) {
    const mode = getCowartAnnotationMode()
    if (mode === 'reference') {
      markSelectedImagesAsAnnotationReferences(this.editor)
      return
    }
    if (mode === 'replace-box') {
      this.parent.transition('boxing', info)
      return
    }
    this.parent.transition('pointing', info)
  }

  onCancel() {
    this.editor.setCurrentTool('select')
  }
}

class CowartAnnotationPointing extends StateNode {
  static id = 'pointing'

  arrowId = null
  markId = ''
  origin = null

  onEnter() {
    const origin = this.editor.inputs.getOriginPagePoint()
    const scale = this.editor.getResizeScaleFactor()
    const color = getAnnotationColor(this.editor)
    const size = getCowartAnnotationStrokeSize()
    const arrowId = createShapeId()

    this.arrowId = arrowId
    this.origin = { x: origin.x, y: origin.y }
    this.markId = this.editor.markHistoryStoppingPoint(`creating_annotation:${arrowId}`)

    this.editor.createShape({
      id: arrowId,
      type: 'arrow',
      x: origin.x,
      y: origin.y,
      meta: {
        cowartAnnotationArrow: true,
        cowartAnnotationStrokeSize: size
      },
      props: {
        kind: 'arc',
        dash: 'draw',
        size,
        fill: 'none',
        color,
        labelColor: color,
        bend: 0,
        start: { x: 0, y: 0 },
        end: { x: 1, y: 0 },
        arrowheadStart: 'none',
        arrowheadEnd: 'arrow',
        richText: toRichText(''),
        labelPosition: ANNOTATION_LABEL_POSITION,
        font: 'draw',
        scale
      }
    })
  }

  onPointerMove() {
    this.updateArrowEnd()
  }

  onPointerUp() {
    this.complete()
  }

  onCancel() {
    this.cancel()
  }

  onInterrupt() {
    this.cancel()
  }

  updateArrowEnd() {
    if (!this.arrowId || !this.origin) return

    const point = this.editor.inputs.getCurrentPagePoint()
    this.editor.updateShapes([
      {
        id: this.arrowId,
        type: 'arrow',
        props: {
          end: {
            x: point.x - this.origin.x,
            y: point.y - this.origin.y
          }
        }
      }
    ])
  }

  complete() {
    if (!this.arrowId || !this.origin) {
      this.editor.setCurrentTool(ANNOTATION_TOOL_ID)
      return
    }

    this.updateArrowEnd()

    const point = this.editor.inputs.getCurrentPagePoint()
    const dx = point.x - this.origin.x
    const dy = point.y - this.origin.y
    const length = Math.hypot(dx, dy)

    if (length < ANNOTATION_MIN_LENGTH / this.editor.getZoomLevel()) {
      this.editor.bailToMark(this.markId)
      this.parent.transition('idle')
      return
    }

    this.editor.updateShapes([
      {
        id: this.arrowId,
        type: 'arrow',
        props: {
          bend: getDefaultAnnotationArrowBend(dx, dy, this.editor.getResizeScaleFactor())
        }
      }
    ])

    openCowartAnnotationDialog(this.editor, this.arrowId, 'arrow')
    this.parent.transition('idle')
  }

  cancel() {
    if (this.arrowId) {
      this.editor.bailToMark(this.markId)
    }
    this.parent.transition('idle')
  }
}

class CowartAnnotationBoxing extends StateNode {
  static id = 'boxing'

  boxId = null
  markId = ''
  origin = null

  onEnter() {
    const origin = this.editor.inputs.getOriginPagePoint()
    const scale = this.editor.getResizeScaleFactor()
    const color = getAnnotationColor(this.editor)
    const size = getCowartAnnotationStrokeSize()
    const boxId = createShapeId()

    this.boxId = boxId
    this.origin = { x: origin.x, y: origin.y }
    this.markId = this.editor.markHistoryStoppingPoint(`creating_annotation_box:${boxId}`)

    this.editor.createShape({
      id: boxId,
      type: 'geo',
      x: origin.x,
      y: origin.y,
      meta: {
        cowartAnnotationRegion: true,
        cowartAnnotationRole: 'local-replace-region',
        cowartAnnotationStrokeSize: size
      },
      props: {
        geo: 'rectangle',
        w: 1,
        h: 1,
        color,
        dash: 'dashed',
        fill: 'none',
        size,
        scale
      }
    })
  }

  onPointerMove() {
    this.updateBoxBounds()
  }

  onPointerUp() {
    this.complete()
  }

  onCancel() {
    this.cancel()
  }

  onInterrupt() {
    this.cancel()
  }

  updateBoxBounds() {
    if (!this.boxId || !this.origin) return

    const point = this.editor.inputs.getCurrentPagePoint()
    const x = Math.min(this.origin.x, point.x)
    const y = Math.min(this.origin.y, point.y)
    const w = Math.abs(point.x - this.origin.x)
    const h = Math.abs(point.y - this.origin.y)

    this.editor.updateShapes([
      {
        id: this.boxId,
        type: 'geo',
        x,
        y,
        props: {
          w: Math.max(1, w),
          h: Math.max(1, h)
        }
      }
    ])
  }

  complete() {
    if (!this.boxId || !this.origin) {
      this.editor.setCurrentTool(ANNOTATION_TOOL_ID)
      return
    }

    this.updateBoxBounds()

    const point = this.editor.inputs.getCurrentPagePoint()
    const w = Math.abs(point.x - this.origin.x)
    const h = Math.abs(point.y - this.origin.y)

    if (Math.min(w, h) < ANNOTATION_MIN_LENGTH / this.editor.getZoomLevel()) {
      this.editor.bailToMark(this.markId)
      this.parent.transition('idle')
      return
    }

    openCowartAnnotationDialog(this.editor, this.boxId, 'region')
    this.parent.transition('idle')
  }

  cancel() {
    if (this.boxId) {
      this.editor.bailToMark(this.markId)
    }
    this.parent.transition('idle')
  }
}

const cowartUiOverrides = {
  translations: {
    en: {
      'tool.ai-image': AI_IMAGE_HOLDER_LABEL,
      'tool.cowart-annotation': ANNOTATION_TOOL_LABEL
    },
    'zh-cn': {
      'tool.ai-image': AI_IMAGE_HOLDER_LABEL,
      'tool.cowart-annotation': ANNOTATION_TOOL_LABEL
    }
  },
  tools(editor, tools) {
    return {
      ...tools,
      arrow: {
        ...tools.arrow,
        kbd: undefined
      },
      [AI_IMAGE_TOOL_ID]: {
        id: AI_IMAGE_TOOL_ID,
        label: 'tool.ai-image',
        icon: 'tool-frame',
        kbd: 'a',
        onSelect() {
          createAiImageHolderAtViewportCenter(editor)
        },
        onDragStart(source, info) {
          const scale = editor.getResizeScaleFactor()
          onDragFromToolbarToCreateShape(editor, info, {
            createShape: (id) =>
              createAiImageHolderShape(editor, id, {
                props: {
                  w: AI_IMAGE_HOLDER_DEFAULT_W * scale,
                  h: AI_IMAGE_HOLDER_DEFAULT_H * scale
                }
              }),
            onDragEnd: (id) => editor.select(id)
          })
        },
        meta: {
          cowartTool: 'ai-image-holder'
        }
      },
      [ANNOTATION_TOOL_ID]: {
        id: ANNOTATION_TOOL_ID,
        label: 'tool.cowart-annotation',
        icon: annotationToolIcon,
        kbd: 'c',
        onSelect() {
          unlockGlobalToolLock(editor)
          editor.setCurrentTool(ANNOTATION_TOOL_ID)
        },
        meta: {
          cowartTool: 'annotation'
        }
      }
    }
  }
}

const cowartComponents = {
  Toolbar: CowartToolbar
}

function CowartToolbarItem({ toolId }) {
  const editor = useEditor()
  const isSelected = useValue(
    `is ${toolId} selected`,
    () => editor.getCurrentToolId() === toolId,
    [editor, toolId]
  )

  return <TldrawUiMenuToolItem toolId={toolId} isSelected={isSelected} />
}

function CowartAnnotationToolbarItem() {
  const editor = useEditor()
  const [mode, setMode] = useState(() => getInitialCowartAnnotationMode())
  const [strokeSize, setStrokeSize] = useState(() => getInitialCowartAnnotationStrokeSize())
  const [feedback, setFeedback] = useState('')
  const isSelected = useValue(
    'is annotation selected',
    () => editor.getCurrentToolId() === ANNOTATION_TOOL_ID,
    [editor]
  )
  const selectedMode = ANNOTATION_MODE_OPTIONS.find((option) => option.value === mode) ?? ANNOTATION_MODE_OPTIONS[0]

  function flashFeedback(message) {
    setFeedback(message)
    window.clearTimeout(window.__cowartAnnotationFeedbackTimer)
    window.__cowartAnnotationFeedbackTimer = window.setTimeout(() => setFeedback(''), 1800)
  }

  function activateMode(nextMode) {
    const safeMode = setCowartAnnotationMode(nextMode)
    setMode(safeMode)

    if (safeMode === 'reference') {
      const markedCount = markSelectedImagesAsAnnotationReferences(editor)
      flashFeedback(
        markedCount > 0
          ? `\u5df2\u6807\u4e3a\u53c2\u8003\u56fe x${markedCount}`
          : '\u5148\u9009\u4e2d\u8981\u4f5c\u4e3a\u53c2\u8003\u7684\u56fe\u7247'
      )
      return
    }

    unlockGlobalToolLock(editor)
    editor.setCurrentTool(ANNOTATION_TOOL_ID)
    flashFeedback(safeMode === 'replace-box' ? '\u62d6\u62fd\u6846\u9009\u5c40\u90e8\u66ff\u6362\u533a\u57df' : '')
  }

  function updateStrokeSize(nextSize) {
    const safeSize = setCowartAnnotationStrokeSize(nextSize)
    setStrokeSize(safeSize)
    if (editor?.getCurrentToolId?.() === ANNOTATION_TOOL_ID) {
      unlockGlobalToolLock(editor)
    }
  }

  return (
    <div className="cowart-annotation-tool-group">
      <button
        aria-label={`${ANNOTATION_TOOL_LABEL} ${selectedMode.label}`}
        aria-pressed={isSelected ? 'true' : 'false'}
        className="tlui-button tlui-button__tool cowart-annotation-toolbar-button"
        data-testid={`tools.${ANNOTATION_TOOL_ID}`}
        data-value={ANNOTATION_TOOL_ID}
        draggable={false}
        onClick={() => activateMode(mode)}
        onTouchStart={(event) => {
          event.preventDefault()
          activateMode(mode)
        }}
        title={selectedMode.title}
        type="button"
      >
        {annotationToolIcon}
        <span className="cowart-annotation-toolbar-label" draggable={false}>
          {selectedMode.label}
        </span>
      </button>
      <select
        aria-label="\u6807\u6ce8\u6a21\u5f0f"
        className="cowart-annotation-mode-select"
        data-testid="cowart-annotation-mode"
        onChange={(event) => activateMode(event.target.value)}
        title="\u9009\u62e9\u6807\u6ce8\u6a21\u5f0f"
        value={mode}
      >
        {ANNOTATION_MODE_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <label className="cowart-annotation-stroke-control" title="\u753b\u7b14\u7c97\u7ec6">
        <span>{'\u7c97\u7ec6'}</span>
        <select
          aria-label="\u753b\u7b14\u7c97\u7ec6"
          className="cowart-annotation-stroke-select"
          data-testid="cowart-annotation-stroke-size"
          onChange={(event) => updateStrokeSize(event.target.value)}
          value={strokeSize}
        >
          {ANNOTATION_STROKE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      {feedback && <span className="cowart-annotation-feedback">{feedback}</span>}
    </div>
  )
}

function CowartPromptToolbarItem({ onOpen }) {
  return (
    <button
      aria-label={AI_PROMPT_TOOL_LABEL}
      className="tlui-button tlui-button__tool cowart-prompt-toolbar-button"
      data-testid="tools.cowart-prompt-generate"
      draggable={false}
      onClick={onOpen}
      onTouchStart={(event) => {
        event.preventDefault()
        onOpen()
      }}
      title={AI_PROMPT_TOOL_LABEL}
      type="button"
    >
      <span className="cowart-prompt-tool-icon" draggable={false}>
        AI
      </span>
      <span className="cowart-prompt-toolbar-label" draggable={false}>
        {AI_PROMPT_TOOL_LABEL}
      </span>
    </button>
  )
}

function CowartToolbarDivider() {
  return <div aria-orientation="vertical" className="cowart-toolbar-divider" role="separator" />
}

function CowartToolbar(props) {
  return (
    <DefaultToolbar {...props} maxItems={9}>
      <CowartAnnotationToolbarItem />
      <CowartPromptToolbarItem onOpen={props.onPromptOpen} />
      <CowartToolbarDivider />
      <SelectToolbarItem />
      <HandToolbarItem />
      <CowartToolbarItem toolId={AI_IMAGE_TOOL_ID} />
      <CowartToolbarDivider />
      <AssetToolbarItem />
      <DrawToolbarItem />
      <EraserToolbarItem />
      <TextToolbarItem />
      <ArrowToolbarItem />
      <NoteToolbarItem />
      <RectangleToolbarItem />
      <EllipseToolbarItem />
      <TriangleToolbarItem />
      <DiamondToolbarItem />
      <HexagonToolbarItem />
      <OvalToolbarItem />
      <RhombusToolbarItem />
      <StarToolbarItem />
      <CloudToolbarItem />
      <HeartToolbarItem />
      <XBoxToolbarItem />
      <CheckBoxToolbarItem />
      <ArrowLeftToolbarItem />
      <ArrowUpToolbarItem />
      <ArrowDownToolbarItem />
      <ArrowRightToolbarItem />
      <LineToolbarItem />
      <HighlightToolbarItem />
      <LaserToolbarItem />
      <FrameToolbarItem />
    </DefaultToolbar>
  )
}

function CowartImageActionBar({ editor }) {
  const selection = useValue(
    'cowart image action selection',
    () => {
      const selectedImages = getSelectedImageShapes(editor)
      const selectedGroupImages = getSelectedGroupImageShapes(editor)
      const previewShape = selectedImages[0] ?? selectedGroupImages[0] ?? null
      const groupedImages = selectedImages[0] ? getGroupedImageSiblings(editor, selectedImages[0]) : []
      const groupParent = selectedImages[0] ? getImageGroupParent(editor, selectedImages[0]) : null
      return {
        selectedImages,
        selectedGroupImages,
        preview: getImagePreviewData(editor, previewShape),
        canGroupImages: selectedImages.length >= 2,
        groupParentId: groupParent?.id ?? null,
        groupedImageIds: groupedImages.map((shape) => shape.id)
      }
    },
    [editor]
  )
  const [preview, setPreview] = useState(null)

  if (!selection.preview && selection.selectedImages.length === 0 && selection.selectedGroupImages.length === 0) {
    return null
  }

  const imageCount = Math.max(selection.selectedImages.length, selection.selectedGroupImages.length)

  function groupSelectedImages() {
    const ids = selection.selectedImages.map((shape) => shape.id)
    if (ids.length < 2) return
    editor.groupShapes(ids)
    editor.setCurrentTool('select.idle')
  }

  function selectImageGroup() {
    if (selection.groupParentId) {
      editor.select(selection.groupParentId)
      editor.setCurrentTool('select.idle')
      return
    }
    if (selection.groupedImageIds.length > 0) {
      editor.select(...selection.groupedImageIds)
      editor.setCurrentTool('select.idle')
    }
  }

  function zoomToImages() {
    const ids = selection.selectedGroupImages.length
      ? selection.selectedGroupImages.map((shape) => shape.id)
      : selection.selectedImages.map((shape) => shape.id)
    if (ids.length === 0) return
    editor.setSelectedShapes(ids)
    editor.zoomToSelection({ animation: { duration: editor.options.animationMediumMs } })
  }

  return (
    <>
      <div className="cowart-image-actions" data-testid="cowart-image-actions">
        <span className="cowart-image-actions-count">
          {imageCount} {'\u5f20\u56fe\u7247'}
        </span>
        <button
          disabled={!selection.preview}
          onClick={() => setPreview(selection.preview)}
          type="button"
        >
          {'\u653e\u5927\u9884\u89c8'}
        </button>
        <button disabled={!selection.canGroupImages} onClick={groupSelectedImages} type="button">
          {'\u56fe\u7247\u6210\u7ec4'}
        </button>
        <button disabled={!selection.groupParentId} onClick={selectImageGroup} type="button">
          {'\u9009\u4e2d\u6574\u7ec4'}
        </button>
        <button disabled={imageCount === 0} onClick={zoomToImages} type="button">
          {'\u5b9a\u4f4d'}
        </button>
      </div>
      {preview && <CowartImagePreview preview={preview} onClose={() => setPreview(null)} />}
    </>
  )
}

function CowartImagePreview({ preview, onClose }) {
  return (
    <div
      className="cowart-image-preview"
      data-testid="cowart-image-preview"
      onClick={onClose}
      role="presentation"
    >
      <div className="cowart-image-preview-dialog" onClick={(event) => event.stopPropagation()}>
        <div className="cowart-image-preview-header">
          <span>{preview.name}</span>
          <button aria-label="Close preview" onClick={onClose} type="button">
            {'\u00d7'}
          </button>
        </div>
        <div className="cowart-image-preview-stage">
          <img alt={preview.name} src={preview.src} />
        </div>
        <div className="cowart-image-preview-meta">
          <span>{preview.shapeId}</span>
          {preview.width && preview.height && (
            <span>
              {Math.round(preview.width)} x {Math.round(preview.height)}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}

function CowartAnnotationDialog({ editor }) {
  const [dialog, setDialog] = useState(null)
  const [note, setNote] = useState('')
  const [referenceShapeId, setReferenceShapeId] = useState('')
  const [uploadFile, setUploadFile] = useState(null)
  const [isApplying, setIsApplying] = useState(false)
  const [error, setError] = useState('')
  const imageReferences = useValue(
    'cowart annotation dialog image references',
    () => getCurrentPageImageReferences(editor, dialog?.shapeId ?? null),
    [editor, dialog?.shapeId, dialog?.openedAt]
  )

  useEffect(() => {
    if (!editor) return undefined

    function handleAnnotationDialog(event) {
      const shapeId = event.detail?.shapeId
      const shape = shapeId ? editor.getShape(shapeId) : null
      if (!shape) return

      setDialog({
        shapeId,
        kind: event.detail?.kind || shape.type,
        openedAt: Date.now()
      })
      setNote(shape.meta?.cowartAnnotationText || '')
      setReferenceShapeId(shape.meta?.cowartAnnotationReferenceShapeId || '')
      setUploadFile(null)
      setError('')
    }

    window.addEventListener(ANNOTATION_DIALOG_EVENT, handleAnnotationDialog)
    return () => window.removeEventListener(ANNOTATION_DIALOG_EVENT, handleAnnotationDialog)
  }, [editor])

  if (!editor || !dialog) return null

  async function handleApply(event) {
    event.preventDefault()
    if (isApplying) return

    const shape = editor.getShape(dialog.shapeId)
    if (!shape) {
      setDialog(null)
      return
    }

    setIsApplying(true)
    setError('')
    try {
      let nextReferenceShapeId = referenceShapeId || ''
      if (uploadFile) {
        const uploadedReference = await createUploadedAnnotationReference(editor, uploadFile, dialog.shapeId)
        nextReferenceShapeId = uploadedReference?.id || nextReferenceShapeId
      }

      if (nextReferenceShapeId) {
        markImageShapeAsAnnotationReference(editor, nextReferenceShapeId)
      }

      const cleanNote = note.trim()
      const nextMeta = {
        ...(shape.meta ?? {}),
        cowartAnnotationText: cleanNote,
        cowartAnnotationReferenceShapeId: nextReferenceShapeId || null,
        cowartAnnotationUpdatedAt: new Date().toISOString()
      }
      const update = {
        id: shape.id,
        type: shape.type,
        meta: nextMeta
      }

      if (shape.type === 'arrow') {
        update.props = {
          richText: toRichText(cleanNote),
          labelPosition: ANNOTATION_LABEL_POSITION
        }
      }

      editor.updateShapes([update])
      if (nextReferenceShapeId && editor.getShape(nextReferenceShapeId)) {
        editor.select(shape.id, nextReferenceShapeId)
      } else {
        editor.select(shape.id)
      }
      setDialog(null)
    } catch (applyError) {
      setError(applyError instanceof Error ? applyError.message : String(applyError))
    } finally {
      setIsApplying(false)
    }
  }

  return (
    <div className="cowart-annotation-dialog-backdrop" role="presentation">
      <form
        aria-modal="true"
        className="cowart-annotation-dialog"
        data-testid="cowart-annotation-dialog"
        onSubmit={handleApply}
        role="dialog"
      >
        <div className="cowart-annotation-dialog-header">
          <strong>{dialog.kind === 'region' ? '\u6846\u9009\u66ff\u6362\u6807\u6ce8' : '\u7ebf\u6027\u6807\u6ce8'}</strong>
          <button
            aria-label="\u5173\u95ed"
            className="cowart-annotation-dialog-close"
            onClick={() => setDialog(null)}
            type="button"
          >
            {'\u00d7'}
          </button>
        </div>
        <label className="cowart-annotation-dialog-field">
          <span>{'\u6587\u5b57\u6807\u6ce8'}</span>
          <textarea
            autoFocus
            data-testid="cowart-annotation-note"
            onChange={(event) => setNote(event.target.value)}
            placeholder="\u8f93\u5165\u4fee\u6539\u8981\u6c42\u6216\u5907\u6ce8..."
            value={note}
          />
        </label>
        <label className="cowart-annotation-dialog-field">
          <span>{'\u753b\u5e03\u53c2\u8003\u56fe'}</span>
          <select
            data-testid="cowart-annotation-reference-select"
            onChange={(event) => setReferenceShapeId(event.target.value)}
            value={referenceShapeId}
          >
            <option value="">{'\u4e0d\u9009\u62e9'}</option>
            {imageReferences.map((image) => (
              <option key={image.shapeId} value={image.shapeId}>
                {image.name}
              </option>
            ))}
          </select>
        </label>
        <label className="cowart-annotation-dialog-field">
          <span>{'\u4e0a\u4f20\u53c2\u8003\u56fe'}</span>
          <input
            accept="image/*"
            data-testid="cowart-annotation-upload"
            onChange={(event) => setUploadFile(event.target.files?.[0] ?? null)}
            type="file"
          />
        </label>
        {uploadFile && (
          <div className="cowart-annotation-dialog-chip">
            {uploadFile.name}
          </div>
        )}
        {error && <div className="cowart-annotation-dialog-error">{error}</div>}
        <div className="cowart-annotation-dialog-actions">
          <button onClick={() => setDialog(null)} type="button">
            {'\u53d6\u6d88'}
          </button>
          <button disabled={isApplying} type="submit">
            {isApplying ? '\u5e94\u7528\u4e2d...' : '\u5e94\u7528\u6807\u6ce8'}
          </button>
        </div>
      </form>
    </div>
  )
}

function CowartPromptPanel({ editor, isOpen, onClose }) {
  const [prompt, setPrompt] = useState('')
  const [mode, setMode] = useState('generate')
  const [quality, setQuality] = useState('high')
  const [sizePreset, setSizePreset] = useState('holder')
  const [orientation, setOrientation] = useState('landscape')
  const [outputFormat, setOutputFormat] = useState('png')
  const [backgroundMode, setBackgroundMode] = useState('keep')
  const [referenceSource, setReferenceSource] = useState('none')
  const [referenceIntent, setReferenceIntent] = useState('local-replace')
  const [customWidth, setCustomWidth] = useState(1024)
  const [customHeight, setCustomHeight] = useState(1024)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [generationRequest, setGenerationRequest] = useGenerationRequestState(isOpen)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isCancelling, setIsCancelling] = useState(false)
  const [panelPosition, setPanelPosition] = useState(null)
  const panelRef = useRef(null)
  const panelDragRef = useRef(null)
  const selectedReference = useValue(
    'cowart prompt selected reference',
    () => {
      if (!editor) return null
      const shape = getSelectedImageShape(editor)
      return shape ? getImagePreviewData(editor, shape) : null
    },
    [editor]
  )

  useEffect(() => {
    if (!isOpen) return
    const selectedPrompt = editor ? getSelectedAiImageHolder(editor)?.meta?.cowartImagePrompt : ''
    const selectedImage = editor ? getSelectedImageShape(editor) : null
    setPrompt(typeof selectedPrompt === 'string' ? selectedPrompt : '')
    setMode(selectedImage ? 'edit-selected' : 'generate')
    setReferenceSource(selectedImage ? 'selected' : 'none')
    setStatus('')
    setError('')
  }, [editor, isOpen])

  useEffect(() => {
    if (!isOpen) return
    if (!generationRequest && status === AI_PROMPT_READY_STATUS) {
      setStatus('')
      setError('')
      return
    }
    if (generationRequest && isGenerationBusy(generationRequest) && status === AI_PROMPT_READY_STATUS) {
      setStatus('')
    }
  }, [generationRequest, isOpen, status])

  useEffect(() => {
    if (!isOpen || !panelPosition) return undefined

    function keepPanelInViewport() {
      const rect = panelRef.current?.getBoundingClientRect()
      if (!rect) return
      setPanelPosition((current) => {
        if (!current) return current
        const next = clampPromptPanelPosition(current.x, current.y, rect.width, rect.height)
        return next.x === current.x && next.y === current.y ? current : next
      })
    }

    window.addEventListener('resize', keepPanelInViewport)
    return () => window.removeEventListener('resize', keepPanelInViewport)
  }, [isOpen, panelPosition])

  useEffect(() => {
    if (!isOpen) return undefined

    return () => {
      window.removeEventListener('pointermove', handlePanelDragMove)
      window.removeEventListener('pointerup', handlePanelDragEnd)
      window.removeEventListener('pointercancel', handlePanelDragEnd)
      panelDragRef.current = null
    }
  }, [isOpen])

  if (!isOpen) return null

  function handlePanelDragStart(event) {
    if (event.button !== undefined && event.button !== 0) return
    if (event.target.closest?.('button, input, select, textarea')) return

    const rect = panelRef.current?.getBoundingClientRect()
    if (!rect) return

    const currentPosition = panelPosition ?? { x: rect.left, y: rect.top }
    const nextPosition = clampPromptPanelPosition(
      currentPosition.x,
      currentPosition.y,
      rect.width,
      rect.height
    )

    event.preventDefault()
    setPanelPosition(nextPosition)
    panelDragRef.current = {
      pointerId: event.pointerId,
      offsetX: event.clientX - nextPosition.x,
      offsetY: event.clientY - nextPosition.y,
      width: rect.width,
      height: rect.height
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
    window.addEventListener('pointermove', handlePanelDragMove)
    window.addEventListener('pointerup', handlePanelDragEnd)
    window.addEventListener('pointercancel', handlePanelDragEnd)
  }

  function handlePanelDragMove(event) {
    const drag = panelDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return

    event.preventDefault()
    setPanelPosition(
      clampPromptPanelPosition(
        event.clientX - drag.offsetX,
        event.clientY - drag.offsetY,
        drag.width,
        drag.height
      )
    )
  }

  function handlePanelDragEnd(event) {
    const drag = panelDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return

    panelDragRef.current = null
    event.currentTarget?.releasePointerCapture?.(event.pointerId)
    window.removeEventListener('pointermove', handlePanelDragMove)
    window.removeEventListener('pointerup', handlePanelDragEnd)
    window.removeEventListener('pointercancel', handlePanelDragEnd)
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (!editor || isSubmitting || isCancelling) return
    if (isGenerationBusy(generationRequest)) {
      setError('\u5df2\u6709 AI \u751f\u56fe\u4efb\u52a1\u5728\u6267\u884c\uff0c\u8bf7\u7b49\u5f53\u524d\u4efb\u52a1\u5b8c\u6210')
      setStatus('')
      return
    }

    const nextPrompt = prompt.trim()
    if (!nextPrompt) {
      setError(AI_PROMPT_EMPTY_ERROR)
      setStatus('')
      return
    }

    setIsSubmitting(true)
    setError('')
    setStatus(AI_PROMPT_DISPATCHING_STATUS)
    try {
      const savedRequest = await submitPromptGenerationRequest(editor, {
        prompt: nextPrompt,
        mode,
        quality,
        sizePreset,
        orientation,
        outputFormat,
        backgroundMode,
        referenceSource,
        referenceIntent,
        customWidth,
        customHeight
      })
      setGenerationRequest(visibleGenerationRequest(savedRequest?.request))
      setStatus('')
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : String(submitError))
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleCancelGeneration() {
    if (!editor || isCancelling) return

    setIsCancelling(true)
    setError('')
    try {
      await clearGenerationRequest()
      resetPromptHolderStatus(editor, generationRequest)
      setGenerationRequest(null)
      setStatus(AI_PROMPT_CANCELLED_STATUS)
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : String(cancelError))
      setStatus('')
    } finally {
      setIsCancelling(false)
    }
  }

  const generationStatusKey = getGenerationStatusKey(generationRequest)
  const generationProgress = getGenerationStatusProgress(generationRequest)
  const generationStatusDetail = getGenerationStatusDetail(generationRequest)
  const generationBusy = isGenerationBusy(generationRequest)

  return (
    <form
      className="cowart-prompt-panel"
      onSubmit={handleSubmit}
      ref={panelRef}
      style={panelPosition ? { left: `${panelPosition.x}px`, right: 'auto', top: `${panelPosition.y}px` } : undefined}
    >
      <div
        className="cowart-prompt-panel-header"
        onPointerCancel={handlePanelDragEnd}
        onPointerDown={handlePanelDragStart}
        onPointerMove={handlePanelDragMove}
        onPointerUp={handlePanelDragEnd}
        title="\u62d6\u52a8\u79fb\u52a8\u9762\u677f"
      >
        <strong>{AI_PROMPT_TOOL_LABEL}</strong>
        <span className="cowart-prompt-drag-hint" aria-hidden="true">
          {'\u62d6\u52a8'}
        </span>
        <button aria-label="Close" className="cowart-prompt-close" onClick={onClose} type="button">
          {'\u00d7'}
        </button>
      </div>
      <div className="cowart-prompt-mode-grid">
        {PROMPT_MODE_OPTIONS.map((option) => (
          <button
            className={mode === option.value ? 'cowart-prompt-mode is-selected' : 'cowart-prompt-mode'}
            data-testid={`cowart-prompt-mode-${option.value}`}
            key={option.value}
            onClick={() => setMode(option.value)}
            type="button"
          >
            {option.label}
          </button>
        ))}
      </div>
      <textarea
        aria-label={AI_PROMPT_TOOL_LABEL}
        autoFocus
        className="cowart-prompt-input"
        data-testid="cowart-prompt-input"
        onChange={(event) => setPrompt(event.target.value)}
        placeholder={AI_PROMPT_PLACEHOLDER}
        value={prompt}
      />
      <div className="cowart-prompt-reference-grid">
        <label>
          <span>{'\u53c2\u8003\u56fe'}</span>
          <select
            data-testid="cowart-prompt-reference-source"
            value={referenceSource}
            onChange={(event) => setReferenceSource(event.target.value)}
          >
            {REFERENCE_SOURCE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{'\u63a7\u56fe'}</span>
          <select
            data-testid="cowart-prompt-reference-intent"
            value={referenceIntent}
            onChange={(event) => setReferenceIntent(event.target.value)}
          >
            {REFERENCE_INTENT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        {referenceSource === 'selected' && selectedReference && (
          <div className="cowart-prompt-reference-chip" data-testid="cowart-prompt-reference-chip">
            <span>{selectedReference.name}</span>
            <span>{selectedReference.shapeId}</span>
          </div>
        )}
      </div>
      <div className="cowart-prompt-control-grid">
        <label>
          <span>{'\u6e05\u6670\u5ea6'}</span>
          <select
            data-testid="cowart-prompt-quality"
            value={quality}
            onChange={(event) => setQuality(event.target.value)}
          >
            {QUALITY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{'\u5c3a\u5bf8'}</span>
          <select
            data-testid="cowart-prompt-size"
            value={sizePreset}
            onChange={(event) => setSizePreset(event.target.value)}
          >
            {SIZE_PRESET_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{'\u65b9\u5411'}</span>
          <select
            data-testid="cowart-prompt-orientation"
            value={orientation}
            onChange={(event) => setOrientation(event.target.value)}
          >
            {ORIENTATION_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{'\u683c\u5f0f'}</span>
          <select
            data-testid="cowart-prompt-format"
            value={outputFormat}
            onChange={(event) => setOutputFormat(event.target.value)}
          >
            {OUTPUT_FORMAT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className="cowart-prompt-control-wide">
          <span>{'\u80cc\u666f/\u62a0\u56fe'}</span>
          <select
            data-testid="cowart-prompt-background"
            value={backgroundMode}
            onChange={(event) => setBackgroundMode(event.target.value)}
          >
            {BACKGROUND_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {sizePreset === 'custom' && (
        <div className="cowart-prompt-custom-size">
          <label>
            <span>W</span>
            <input
              max="2400"
              min="80"
              data-testid="cowart-prompt-custom-width"
              onChange={(event) => setCustomWidth(event.target.value)}
              type="number"
              value={customWidth}
            />
          </label>
          <label>
            <span>H</span>
            <input
              max="2400"
              min="80"
              data-testid="cowart-prompt-custom-height"
              onChange={(event) => setCustomHeight(event.target.value)}
              type="number"
              value={customHeight}
            />
          </label>
        </div>
      )}
      {generationRequest && (
        <div
          aria-live="polite"
          className={`cowart-prompt-progress is-${generationStatusKey}`}
          data-testid="cowart-prompt-progress"
        >
          <span className="cowart-prompt-progress-dot" aria-hidden="true" />
          <span>
            <strong>{getGenerationStatusLabel(generationRequest)}</strong>
            <span>{getGenerationStatusMessage(generationRequest)}</span>
            {generationStatusDetail && (
              <span className="cowart-prompt-progress-meta">{generationStatusDetail}</span>
            )}
          </span>
          <span className="cowart-prompt-progress-bar" aria-hidden="true">
            <span style={{ width: `${generationProgress}%` }} />
          </span>
          <button
            className="cowart-prompt-progress-reset"
            disabled={isCancelling}
            onClick={handleCancelGeneration}
            type="button"
          >
            {generationBusy ? '\u53d6\u6d88\u4efb\u52a1' : '\u6e05\u9664\u72b6\u6001'}
          </button>
        </div>
      )}
      <div className="cowart-prompt-actions">
        <button
          className="cowart-prompt-submit"
          data-testid="cowart-prompt-submit"
          disabled={!editor || isSubmitting || isCancelling || generationBusy}
          type="submit"
        >
          {isSubmitting
            ? '\u63d0\u4ea4\u4e2d...'
            : isCancelling
              ? '\u6b63\u5728\u505c\u6b62...'
              : generationBusy
                ? '\u4efb\u52a1\u6267\u884c\u4e2d...'
                : AI_PROMPT_TOOL_LABEL}
        </button>
        {(status || error) && (
          <span className={error ? 'cowart-prompt-message is-error' : 'cowart-prompt-message'}>
            {error || status}
          </span>
        )}
      </div>
    </form>
  )
}

function CowartGenerationStatusToast({ onOpen }) {
  const [generationRequest] = useGenerationRequestState(true)

  if (!generationRequest) return null

  const statusKey = getGenerationStatusKey(generationRequest)
  const progress = getGenerationStatusProgress(generationRequest)
  const statusDetail = getGenerationStatusDetail(generationRequest)

  return (
    <button
      className={`cowart-generation-status is-${statusKey}`}
      data-testid="cowart-generation-status"
      onClick={onOpen}
      type="button"
    >
      <span className="cowart-generation-status-dot" aria-hidden="true" />
      <span className="cowart-generation-status-copy">
        <strong>AI {getGenerationStatusLabel(generationRequest)}</strong>
        <span>{getGenerationStatusMessage(generationRequest)}</span>
        {statusDetail && <span className="cowart-generation-status-meta">{statusDetail}</span>}
      </span>
      <span className="cowart-generation-status-bar" aria-hidden="true">
        <span style={{ width: `${progress}%` }} />
      </span>
    </button>
  )
}

function getCowartSelection(editor) {
  const selectedShapeIds = editor.getSelectedShapeIds()
  return selectedShapeIds.map((id) => {
    const shape = editor.getShape(id)
    const asset = shape?.props?.assetId ? editor.getAsset(shape.props.assetId) : null
    return {
      id,
      type: shape?.type ?? null,
      parentId: shape?.parentId ?? null,
      x: shape?.x ?? null,
      y: shape?.y ?? null,
      rotation: shape?.rotation ?? null,
      meta: shape?.meta ?? null,
      isAiImageHolder: shape?.meta?.cowartAiImageHolder === true,
      props: shape?.props ?? null,
      asset: asset
        ? {
            id: asset.id,
            type: asset.type,
            name: asset.props?.name ?? null,
            src: asset.props?.src ?? null,
            w: asset.props?.w ?? null,
            h: asset.props?.h ?? null,
            mimeType: asset.props?.mimeType ?? null,
            fileSize: asset.props?.fileSize ?? null
          }
        : null
    }
  })
}

function getCowartSelectionSnapshot(editor) {
  return {
    selectedShapes: getCowartSelection(editor)
  }
}

function getCowartViewState(editor) {
  const camera = editor.getCamera()
  return {
    version: 1,
    currentPageId: editor.getCurrentPageId(),
    camera: {
      x: camera.x,
      y: camera.y,
      z: camera.z
    },
    viewport: {
      width: window.innerWidth,
      height: window.innerHeight
    }
  }
}

function isRestorableViewState(viewState) {
  return (
    viewState &&
    typeof viewState === 'object' &&
    typeof viewState.currentPageId === 'string' &&
    viewState.camera &&
    Number.isFinite(viewState.camera.x) &&
    Number.isFinite(viewState.camera.y) &&
    Number.isFinite(viewState.camera.z)
  )
}

function restoreCowartViewState(editor, viewState) {
  if (!isRestorableViewState(viewState)) return
  if (!editor.getPage(viewState.currentPageId)) return

  editor.setCurrentPage(viewState.currentPageId)
  editor.setCamera(viewState.camera, { immediate: true, force: true })
}

function writeCowartSelectionState(selectionSnapshot) {
  let stateElement = document.getElementById(SELECTION_STATE_ELEMENT_ID)
  if (!stateElement) {
    stateElement = document.createElement('script')
    stateElement.id = SELECTION_STATE_ELEMENT_ID
    stateElement.type = 'application/json'
    document.body.append(stateElement)
  }

  stateElement.textContent = JSON.stringify({
    ...selectionSnapshot,
    updatedAt: new Date().toISOString()
  })
}

export default function App() {
  const [snapshot, setSnapshot] = useState()
  const [viewState, setViewState] = useState()
  const [loadError, setLoadError] = useState(null)
  const [editor, setEditor] = useState(null)
  const [isPromptPanelOpen, setIsPromptPanelOpen] = useState(false)
  const components = useMemo(
    () => ({
      ...cowartComponents,
      Toolbar: (props) => (
        <CowartToolbar {...props} onPromptOpen={() => setIsPromptPanelOpen(true)} />
      )
    }),
    []
  )

  useEffect(() => {
    const controller = new AbortController()

    async function loadCanvas() {
      try {
        const [canvasResponse, viewStateResponse] = await Promise.all([
          fetch(CANVAS_ENDPOINT, { signal: controller.signal }),
          fetch(VIEW_STATE_ENDPOINT, { signal: controller.signal })
        ])
        if (!canvasResponse.ok) {
          throw new Error(`Failed to load canvas: ${canvasResponse.status}`)
        }
        if (!viewStateResponse.ok) {
          throw new Error(`Failed to load canvas view state: ${viewStateResponse.status}`)
        }
        const [canvasData, viewStateData] = await Promise.all([
          canvasResponse.json(),
          viewStateResponse.json()
        ])
        setSnapshot(normalizeCanvasSnapshotForTldraw(canvasData.snapshot ?? null))
        setViewState(viewStateData.viewState ?? null)
      } catch (error) {
        if (error.name === 'AbortError') return
        setLoadError(error)
        setSnapshot(null)
        setViewState(null)
      }
    }

    loadCanvas()

    return () => controller.abort()
  }, [])

  const handleMount = useCallback((editor) => {
    window.__cowartEditor = editor
    window.__cowartSelection = () => getCowartSelection(editor)
    window.__cowartViewState = () => getCowartViewState(editor)
    setEditor(editor)
    let lastSyncedSelectionState = ''
    let isSelectionStateSaving = false
    let hasPendingSelectionState = false
    let lastSyncedViewState = ''
    let isViewStateSaving = false
    let hasPendingViewState = false

    editor.timers.requestAnimationFrame(() => {
      restoreCowartViewState(editor, viewState)
    })

    async function syncSelectionState() {
      const selectionSnapshot = getCowartSelectionSnapshot(editor)
      writeCowartSelectionState(selectionSnapshot)

      const selectionState = JSON.stringify(selectionSnapshot)
      if (selectionState === lastSyncedSelectionState) return
      lastSyncedSelectionState = selectionState

      if (isSelectionStateSaving) {
        hasPendingSelectionState = true
        return
      }

      isSelectionStateSaving = true
      try {
        const response = await fetch(SELECTION_ENDPOINT, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ...selectionSnapshot,
            updatedAt: new Date().toISOString()
          })
        })
        if (!response.ok) {
          throw new Error(`Failed to save selection: ${response.status}`)
        }
      } catch (error) {
        console.error(error)
      } finally {
        isSelectionStateSaving = false
        if (hasPendingSelectionState) {
          hasPendingSelectionState = false
          syncSelectionState()
        }
      }
    }

    syncSelectionState()
    const selectionStateTimer = window.setInterval(syncSelectionState, 250)

    async function syncViewState() {
      const viewStateSnapshot = {
        ...getCowartViewState(editor),
        updatedAt: new Date().toISOString()
      }

      const nextViewState = JSON.stringify(viewStateSnapshot)
      if (nextViewState === lastSyncedViewState) return
      lastSyncedViewState = nextViewState

      if (isViewStateSaving) {
        hasPendingViewState = true
        return
      }

      isViewStateSaving = true
      try {
        const response = await fetch(VIEW_STATE_ENDPOINT, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: nextViewState
        })
        if (!response.ok) {
          throw new Error(`Failed to save view state: ${response.status}`)
        }
      } catch (error) {
        console.error(error)
      } finally {
        isViewStateSaving = false
        if (hasPendingViewState) {
          hasPendingViewState = false
          syncViewState()
        }
      }
    }

    const viewStateTimer = window.setInterval(syncViewState, 500)
    editor.timers.setTimeout(syncViewState, 100)

    let saveTimer = null
    let isSaving = false
    let hasPendingSave = false
    let hasUnsavedChanges = false
    let isSyncingAnnotationShape = false
    let remoteLoadController = null

    async function saveCanvas() {
      if (!hasUnsavedChanges) return

      if (isSaving) {
        hasPendingSave = true
        return
      }

      isSaving = true
      try {
        const body = JSON.stringify(editor.store.getStoreSnapshot())
        const response = await fetch(CANVAS_ENDPOINT, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body
        })
        if (!response.ok) {
          throw new Error(`Failed to save canvas: ${response.status}`)
        }
        hasUnsavedChanges = false
      } catch (error) {
        console.error(error)
      } finally {
        isSaving = false
        if (hasPendingSave) {
          hasPendingSave = false
          scheduleSave()
        }
      }
    }

    function scheduleSave() {
      hasUnsavedChanges = true
      window.clearTimeout(saveTimer)
      saveTimer = window.setTimeout(saveCanvas, 500)
    }

    async function loadRemoteCanvasSnapshot() {
      remoteLoadController?.abort()
      const controller = new AbortController()
      remoteLoadController = controller

      const preserveLocalChanges = hasUnsavedChanges || isSaving
      const preFetchStore = preserveLocalChanges ? null : editor.store.getStoreSnapshot().store

      try {
        const response = await fetch(CANVAS_ENDPOINT, { signal: controller.signal })
        if (!response.ok) {
          throw new Error(`Failed to refresh canvas: ${response.status}`)
        }

        const canvasData = await response.json()
        const effectivePreserve =
          preserveLocalChanges || (preFetchStore && storeChangedSinceSnapshot(editor, preFetchStore))
        const changedRecords = applyRemoteCanvasSnapshot(editor, canvasData.snapshot, {
          preserveLocalChanges: effectivePreserve
        })
        const insertedImageIds = getRemoteInsertedImageIds(changedRecords)

        if (insertedImageIds.length > 0) {
          editor.timers.requestAnimationFrame(() => {
            const visibleImageIds = insertedImageIds.filter((id) => editor.getShape(id))
            if (visibleImageIds.length === 0) return

            editor.select(...visibleImageIds)
            editor.zoomToSelection({ animation: { duration: editor.options.animationMediumMs } })
          })
        }

        if (changedRecords.length > 0 && effectivePreserve) {
          hasUnsavedChanges = true
          if (isSaving) {
            hasPendingSave = true
          } else {
            scheduleSave()
          }
        }
      } catch (error) {
        if (error.name === 'AbortError') return
        console.error(error)
      } finally {
        if (remoteLoadController === controller) {
          remoteLoadController = null
        }
      }
    }

    const unsubscribe = editor.store.listen(scheduleSave, {
      source: 'user',
      scope: 'document'
    })

    let canvasEvents = null
    if ('EventSource' in window) {
      canvasEvents = new EventSource(CANVAS_EVENTS_ENDPOINT)
      canvasEvents.addEventListener('canvas-changed', loadRemoteCanvasSnapshot)
      canvasEvents.onerror = (error) => {
        console.warn('Cowart canvas live refresh disconnected.', error)
      }
    }

    const unsubscribeAnnotationEditingToolLock = editor.store.listen(
      ({ changes }) => {
        for (const [previous, next] of Object.values(changes.updated)) {
          if (previous?.typeName !== 'instance_page_state') continue
          if (!previous.editingShapeId || next.editingShapeId) continue

          const shape = editor.getShape(previous.editingShapeId)
          if (shape?.meta?.cowartAnnotationArrow !== true) continue

          editor.timers.requestAnimationFrame(() => {
            if (editor.getEditingShapeId()) return
            if (editor.getCurrentToolId() !== 'select') return
            editor.setCurrentTool(ANNOTATION_TOOL_ID)
          })
        }
      },
      {
        source: 'all',
        scope: 'session'
      }
    )

    const unsubscribeAnnotationShapeSync = editor.store.listen(
      ({ changes }) => {
        if (isSyncingAnnotationShape) return

        const updates = []
        for (const [_previous, next] of Object.values(changes.updated)) {
          if (next?.typeName !== 'shape') continue
          if (next.type !== 'arrow') continue
          if (next.meta?.cowartAnnotationArrow !== true) continue

          const props = {}
          if (next.props?.color !== next.props?.labelColor) {
            props.labelColor = next.props.color
          }
          if (next.props?.labelPosition !== ANNOTATION_LABEL_POSITION) {
            props.labelPosition = ANNOTATION_LABEL_POSITION
          }

          if (Object.keys(props).length === 0) continue

          updates.push({
            id: next.id,
            type: 'arrow',
            props
          })
        }

        if (updates.length === 0) return

        isSyncingAnnotationShape = true
        try {
          editor.updateShapes(updates)
        } finally {
          isSyncingAnnotationShape = false
        }
      },
      {
        source: 'all',
        scope: 'document'
      }
    )

    return () => {
      window.clearTimeout(saveTimer)
      window.clearInterval(selectionStateTimer)
      window.clearInterval(viewStateTimer)
      remoteLoadController?.abort()
      canvasEvents?.close()
      if (window.__cowartEditor === editor) {
        delete window.__cowartEditor
        delete window.__cowartSelection
        delete window.__cowartViewState
      }
      setEditor(null)
      document.getElementById(SELECTION_STATE_ELEMENT_ID)?.remove()
      unsubscribe()
      unsubscribeAnnotationEditingToolLock()
      unsubscribeAnnotationShapeSync()
      syncViewState()
      saveCanvas()
    }
  }, [viewState])

  if (snapshot === undefined || viewState === undefined) {
    return (
      <main className="cowart-status" aria-live="polite">
        Loading canvas...
      </main>
    )
  }

  if (loadError) {
    return (
      <main className="cowart-status" aria-live="polite">
        Canvas file could not be loaded.
      </main>
    )
  }

  return (
    <main className="cowart-canvas" aria-label="Cowart infinite canvas">
      <Tldraw
        snapshot={snapshot ?? undefined}
        inferDarkMode
        onMount={handleMount}
        overrides={cowartUiOverrides}
        components={components}
        tools={[CowartAnnotationTool]}
      />
      <CowartPromptPanel
        editor={editor}
        isOpen={isPromptPanelOpen}
        onClose={() => setIsPromptPanelOpen(false)}
      />
      {editor && <CowartAnnotationDialog editor={editor} />}
      {editor && <CowartImageActionBar editor={editor} />}
      <CowartGenerationStatusToast onOpen={() => setIsPromptPanelOpen(true)} />
    </main>
  )
}
