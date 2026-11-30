# Wocus Verification Manual Test Steps

## Test Environment
- Dev server: `npm run dev` (http://localhost:5173)
- Branch: `vocus-app-file-upload-issues-67626`
- Build: `npm run build` ✓ passes

---

## 1. Markdown Import/Export Regression Test

### Import Markdown
1. Open http://localhost:5173
2. Click "Import Markdown" button (file import icon)
3. Select a `.md` file with headings, lists, bold, italic, code blocks
4. Verify content renders correctly in editor

### Export Markdown
1. Create/edit a note with various formatting
2. Press Cmd+S (or click Download button)
3. Open downloaded `.md` file
4. Verify content matches editor

---

## 2. Slash Commands Test

### /table
1. Type `/table` at empty paragraph
2. Press Enter
3. Verify 3x3 table with header row inserted

### /image
1. Type `/image` at empty paragraph
2. Press Enter
3. File picker opens with `accept="image/*"`
4. Select an image file
5. Verify image appears in editor as fileBlock

### /file
1. Type `/file` at empty paragraph
2. Press Enter
3. File picker opens with `accept="*/*"`
4. Select any file
5. Verify file appears as fileBlock with download link

---

## 3. Attachment Upload Test

### Small file (< 1.5MB) - embedded as data URL
1. Click paperclip icon or use `/file`
2. Select small image/text file
3. Verify file appears immediately
4. Reload page - verify attachment persists

### Large file (> 1.5MB) - stored in IndexedDB with Load button
1. Click paperclip icon
2. Select file > 1.5MB (e.g., PDF, video)
3. Verify file appears with "Load" button
4. Click "Load" - verify file loads and shows "Open"/"Download"
5. Reload page - verify "Load" button still works

---

## 4. Paste/Drag-Drop Multiple Files

1. Copy multiple files in Finder/File Explorer
2. Paste in editor (Cmd+V)
3. Verify all files inserted in order
4. Drag multiple files onto editor
6. Verify all files inserted in order

---

## 5. Attachment Removal & Note Deletion Cleanup

### Remove single attachment
1. Click ✕ on fileBlock
2. Verify fileBlock removed from editor
3. Check IndexedDB - file should be deleted (open DevTools > Application > IndexedDB > wocus > files)

### Delete note with attachments
1. Create note with attachments
2. Delete note (via sidebar or keyboard shortcut)
3. Verify note removed
4. Check IndexedDB - all associated files should be deleted

---

## 6. Portable Export/Import

### Export portable
1. Create note with attachments (mix of small and large)
2. Click "Export portable" button (box-archive icon)
3. Verify `.wocus.zip` downloads
4. Extract zip - verify contains:
   - `note.md` - markdown content
   - `manifest.json` - with noteId, title, files array
   - `attachments/` - binary files

### Import portable (fresh browser)
1. Open incognito/private window
2. Go to http://localhost:5173
3. Click "Import portable" button (box-open icon)
4. Select exported `.wocus.zip`
5. Verify note and all attachments restored
6. Click "Load" on large files - verify they open/download

---

## 7. Existing Notes Compatibility

1. Create notes on `main` branch
2. Switch to `vocus-app-file-upload-issues-67626`
3. Open existing notes
4. Verify they load and edit correctly
5. Add attachments to existing notes
6. Verify everything works

---

## 8. Error Handling

### IndexedDB write failure
1. Fill IndexedDB quota (or mock failure)
2. Try to upload large file
3. Verify error toast appears: "Failed to store locally..."

### Missing blob
1. Delete file from IndexedDB manually
2. Click "Load" on fileBlock
3. Verify error: "File missing from storage"

### Large file size limit
1. Try to upload file > 15MB
2. Verify error: "is too large (X MB). Limit is 15 MB."

---

## 9. Build & Deployment

### Production build
```bash
npm run build
# Should complete without errors
```

### Preview build
```bash
npm run preview
# Test production build locally
```

---

## Acceptance Criteria Checklist (from Issue #3)

- [ ] No temporary `blob:` URL is persisted in note JSON/HTML or portable exports
- [ ] Attachments survive portable export/import to a fresh browser profile
- [ ] IndexedDB failures are visible and do not silently create unusable attachment nodes
- [ ] Paste/drop and toolbar upload work with one or multiple files
- [ ] Removing attachments cleans up orphaned local records without deleting still-referenced files
- [ ] Existing Markdown import/export and slash commands remain functional
- [ ] Production build and automated tests pass, with logs/results recorded
- [ ] PR #2 contains the finished implementation and a concise verification report
