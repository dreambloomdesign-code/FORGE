---
name: cowart-fast-annotated-imagegen
description: "Fast Cowart annotation/prompt-to-image workflow that wraps built-in imagegen. Use when the user says to generate from Cowart/Cowart canvas annotations, a Cowart AI prompt panel, according to annotations, \\u6309\\u7167\\u6807\\u6ce8\\u751f\\u6210, \\u6309\\u6279\\u6ce8\\u751f\\u6210, or \\u5f00\\u59cb\\u751f\\u6210 after marking a Cowart image or entering a prompt in Cowart. Automatically connect to the running Cowart canvas, extract the current prompt request, annotated image, or holder, generate a clean bitmap with imagegen, and insert the result back into Cowart without the long manual inspection chain."
---

# Cowart Fast Annotated ImageGen

## Core Rule

Use this skill as the complete shortcut path. Do not load the general `imagegen`, `cowart-image-gen`, or `cowart-image-edit` skills unless this skill explicitly fails and you need a fallback. Use the built-in `image_gen` tool, not the CLI/API fallback.

FORGE packaging note: this skill is meant to travel with the modified Cowart plugin UI. It assumes Cowart can create prompt-panel requests, annotation dialogs with text/reference/upload metadata, red local replacement boxes, and progress states.

## Fast Workflow

1. Ensure Cowart is reachable at the current browser URL or `http://127.0.0.1:43217/`.
   - If it is not reachable, start the Cowart service for the current project using the Cowart plugin's `scripts/start-canvas.sh <project-dir>` workflow, then continue.
   - Prefer Cowart MCP tools when visible: `get_cowart_selection` and `insert_cowart_image`.

2. Run the bundled extractor before doing any manual canvas inspection. It checks `/api/generation-request` first, then falls back to the current selection and nearby annotations:

   ```powershell
   py .\scripts\extract_cowart_annotation_brief.py --project-dir "C:\path\to\project" --cowart-url "http://127.0.0.1:43217"
   ```

   On non-Windows systems use `python` instead of `py`.

3. Read the returned JSON:
   - `sourceImagePath`: local image to inspect with `view_image` before generation when present.
   - `referenceImagePaths`: local reference images to inspect with `view_image` before generation when present.
   - `referenceSource` / `referenceIntent`: requested control source and use, such as selected reference image, annotated image, local replacement, composition, style, or identity preservation.
   - `prompt`: ready-to-use image generation prompt.
   - `anchorShapeId`: shape to use when inserting the result.
   - `anchorShapeMissing`: when true, the original prompt-panel holder/shape disappeared before insertion; omit `anchorShapeId` and insert into the current Cowart viewport/page.
   - `displayWidth` / `displayHeight`: desired Cowart display size.
   - `fileName`: suggested timestamped asset filename.
   - `mode`: `generate`, `edit-selected`, `cutout`, or `three-view` for the Cowart prompt panel; `annotation-edit` and `holder-generate` are fallback annotation/holder modes.
   - `quality`: `draft`, `standard`, `high`, `2k`, or `4k`.
   - `sizePreset` / `orientation`: Cowart target such as `a4`, `a3`, `a2`, `4:3`, `16:9`, `21:9`, `3:2`, `custom`, `landscape`, or `portrait`.
   - `requestedOutputFormat` / `outputFormat`: user-requested export format and the actual safe output format. Transparent output always uses PNG.
   - `postProcess`: optional actions such as `targetLongEdge: 2048` or `4096`, `transparent: true`, `keyColor: "#00ff00"`, and `outputFormat`.

4. Before extracting or calling `image_gen`, claim the pending request when `/api/generation-request/claim` is available. This atomically flips a `pending` request to `running`, gives Cowart immediate feedback, and avoids duplicate executors doing the same work:

   ```powershell
   Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:43217/api/generation-request/claim" -ContentType "application/json" -Body '{"executor":"codex","progressMessage":"Codex claimed the request and is preparing imagegen"}'
   ```

   If the response says `claimed: false`, continue only when the returned request is already `running` for the same user request. If the claim endpoint is unavailable, keep the compatible fallback: update `/api/generation-request` when `generationRequest` is present:

   ```json
   {
     "status": "running",
     "progressMessage": "Codex is calling imagegen",
     "progressValue": 58,
     "startedAt": "<iso timestamp>"
   }
   ```

5. If `sourceImagePath` exists, call `view_image` exactly once on that file so the built-in image generator can see the visual base. Then inspect each unique file in `referenceImagePaths` exactly once, skipping duplicates already viewed as `sourceImagePath`. Do not inspect the whole canvas first.

6. Call `image_gen` with `prompt` from the extractor. Keep the generated bitmap clean:
   - preserve source composition, style, characters, and aspect ratio unless an annotation says otherwise
   - apply arrow labels and nearby notes literally
   - remove red arrows, labels, scribbles, selection handles, UI chrome, and other annotation artifacts
   - keep requested in-image text verbatim
   - for `edit-selected`, use `sourceImagePath` as the visual source and apply the prompt as an edit
   - for `cutout`, isolate the person or main subject; if `postProcess.transparent` is true, generate on a flat `#00ff00` chroma-key background
   - for `three-view`, create a front/side/back orthographic sheet with consistent scale, proportions, materials, and baseline alignment
   - for `referenceIntent: "local-replace"`, use image annotations and arrow targets as local replacement references; preserve unmarked source regions
   - for `referenceIntent: "composition"`, follow the reference image's pose, camera, layout, and proportions
   - for `referenceIntent: "style"`, follow material, lighting, palette, and rendering finish
   - for `referenceIntent: "identity"`, preserve recognizable subject/product/character details
   - for `quality: "2k"` or `"4k"`, ask for ultra-high-detail output, crisp edges, and production-ready line/detail quality; 4K requests should be post-processed to long edge 4096 when possible

7. Resolve the generated local file path:
   - Prefer the exact path returned by the `image_gen` tool.
   - Otherwise choose only a file under `$CODEX_HOME/generated_images` whose timestamp is newer than the generation call start time.
   - Never reuse a stale generated image just because it is newest overall.

8. Apply requested post-processing before insertion when `postProcess` asks for it:
   - If `postProcess.transparent` is true, run the imagegen helper against the generated chroma-key image:

     ```powershell
     py "$env:CODEX_HOME\skills\.system\imagegen\scripts\remove_chroma_key.py" --input "<generated image>" --out "<final png>" --key-color "#00ff00" --soft-matte --edge-feather 1 --spill-cleanup --force
     ```

   - If `targetLongEdge` is `2048` or `4096` and the bitmap is smaller, upscale a copy with Pillow/Lanczos to that long edge. This improves canvas usability and export size; it does not invent real extra detail beyond the image model output.
   - If `outputFormat` is `jpg`, convert the final image to RGB JPG after all other steps. Do not convert transparent results to JPG.
   - Use the post-processed file path for insertion, and keep `fileName` aligned with the final extension.

   For red-marked text removal prompts such as "remove the red-circled text", "delete marked text", `去除画红圈中的文字`, or `文字不要`, use the bundled deterministic helpers when exact layout preservation matters:

   ```powershell
   py .\scripts\decode_cowart_red_marks.py --project-dir "<project>" --cowart-url "<url>" --source-shape-id "<brief.sourceShapeId>" --source-image "<brief.sourceImagePath>" --out-prefix "<project>\generated\forge-red-marks"
   py .\scripts\remove_marked_text.py --regions-json "<project>\generated\forge-red-marks-regions.json" --preview "<project>\generated\preview.png" --output "<project>\generated\final.jpg" --target-long-edge 4096 --output-format jpg
   ```

   Still call `image_gen` once for the model workflow, but insert the deterministic file when it better preserves the original board and only the marked local text should disappear.

9. Before inserting, update the request to:

   ```json
   { "status": "inserting", "progressMessage": "Writing image back to Cowart", "progressValue": 82 }
   ```

10. Insert through Cowart MCP:

   ```json
   {
     "imagePath": "<final local image>",
     "projectDir": "<current project>",
     "cowartUrl": "http://127.0.0.1:43217",
     "anchorShapeId": "<brief.anchorShapeId>",
     "placement": "right",
     "margin": 40,
     "matchAnchor": true,
     "fileName": "<brief.fileName>",
     "shapeMeta": { "cowartGeneratedFromFastAnnotationImagegen": true },
     "altText": "<brief.altText>"
   }
   ```

   For `holder-generate`, use the selected holder as `anchorShapeId` and keep `matchAnchor: true`. If the MCP tool cannot place inside a frame holder exactly, place the generated image beside the holder instead of hand-writing tldraw records. If `anchorShapeMissing` is true or `anchorShapeId` is empty, omit `anchorShapeId`, pass `pageId`, and let the MCP insert fallback place the image in the current Cowart viewport; do not retry by writing raw tldraw JSON.
   For `edit-selected` and `cutout`, keep the original source image and place the result beside it with `matchAnchor: true`.

11. If insertion succeeds, update the consumed prompt request:

   ```json
   {
     "status": "done",
     "progressMessage": "Image generated on canvas",
     "progressValue": 100,
     "completedAt": "<iso timestamp>",
     "resultShapeId": "<insert result shape id>",
     "resultAssetFile": "<insert result asset file>"
   }
   ```

   Do not immediately clear a successful request; Cowart uses the short-lived `done` status as visible progress feedback. If generation fails, set `status: "error"` and include a concise `errorMessage`.

12. If the user explicitly asks to clear the current status, clear the consumed prompt request:

   ```bash
   curl -s -X DELETE http://127.0.0.1:43217/api/generation-request
   ```

13. Final response: report only the saved asset path, new shape id, final format/quality, and the prompt or annotation actions applied. Keep it short.

## Extraction Semantics

- Treat the current Cowart selection as authoritative.
- If a Cowart prompt-panel request mentions annotations but has no `sourceShapeId`, automatically use the single uniquely annotated image on the canvas as the source image.
- If the selected shape is an image inside a group, use the same group as the annotation scope.
- Extract red arrows and their labels first. Use arrow tips to locate the target region.
- Treat Cowart annotation toolbar modes as structured control data:
  - Image shapes with `cowartAnnotationReferenceImage` are explicit reference/control images even when they have no typed label.
  - Annotation arrows and boxes can carry `cowartAnnotationText` and `cowartAnnotationReferenceShapeId` from the post-draw annotation dialog; use both as high-priority local edit instructions.
  - Shapes with `cowartAnnotationRegion` / `local-replace-region` are boxed local replacement regions; replace only inside the normalized box and preserve everything outside it.
- Interpret common Chinese labels directly:
  - `\u6539\u6210X`, `\u6539\u4e3aX`, `\u6362\u6210X`: replace the pointed text/object with exact `X`.
  - `\u4e0d\u8981`, `\u5220\u9664`, `\u53bb\u6389`: remove the pointed content or object.
  - Other labels: apply the label literally to the pointed region.
- If no readable annotation labels are found but visual red marks exist, use a real current Cowart screenshot as an additional visual reference; otherwise ask the user for one short clarification.

## Guardrails

- Do not delete, move, hide, or overwrite the original image or annotations.
- Do not create a new holder just to perform the task.
- Do not manually edit `cowart-canvas.json` unless Cowart MCP insertion is unavailable.
- Do not use Photoshop, CLI image generation, or external APIs unless the user explicitly asks.
- Do not spend time on browser screenshots when the extractor returns a complete prompt.
