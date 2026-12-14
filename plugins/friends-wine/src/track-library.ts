import type { PluginHttpService } from "@orahako/sdk"

export const BUILTIN_TRACK_ID = "builtin"
export const MAX_TRACK_BYTES = 25 * 1024 * 1024

export interface CustomTrackMeta {
  readonly id: string
  readonly name: string
  readonly mimeType: string
  readonly size: number
  readonly addedAt: number
}

interface StoredTrackBlob {
  readonly id: string
  readonly bytes: ArrayBuffer
}

interface LegacyTrackRecord extends CustomTrackMeta {
  readonly bytes?: ArrayBuffer
}

const DB_NAME = "orahako-friends-wine-tracks"
const DB_VERSION = 2
const LEGACY_STORE = "tracks"
const META_STORE = "tracks_meta"
const BLOB_STORE = "tracks_blob"

export function sanitizeTrackName(raw: string): string {
  const trimmed = raw.trim().replace(/\.[a-z0-9]{2,5}$/i, "")
  return trimmed.slice(0, 64) || "自定义音频"
}

export function formatTrackSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB"
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function isDisallowedContentType(contentType: string): boolean {
  const lower = contentType.toLowerCase().split(";")[0].trim()
  if (!lower) return false
  return (
    lower.startsWith("text/") ||
    lower.startsWith("image/") ||
    lower === "application/json" ||
    lower === "application/xml" ||
    lower === "application/xhtml+xml" ||
    lower === "application/javascript"
  )
}

function openTracksDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null)
  return new Promise((resolve) => {
    let settled = false
    const finish = (db: IDBDatabase | null) => {
      if (settled) return
      settled = true
      resolve(db)
    }
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION)
      request.onupgradeneeded = () => {
        const db = request.result
        const tx = request.transaction
        const metaStore = db.objectStoreNames.contains(META_STORE)
          ? tx?.objectStore(META_STORE)
          : db.createObjectStore(META_STORE, { keyPath: "id" })
        const blobStore = db.objectStoreNames.contains(BLOB_STORE)
          ? tx?.objectStore(BLOB_STORE)
          : db.createObjectStore(BLOB_STORE, { keyPath: "id" })

        if (db.objectStoreNames.contains(LEGACY_STORE) && tx && metaStore && blobStore) {
          const legacyStore = tx.objectStore(LEGACY_STORE)
          const cursorReq = legacyStore.openCursor()
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result
            if (!cursor) {
              if (db.objectStoreNames.contains(LEGACY_STORE)) {
                db.deleteObjectStore(LEGACY_STORE)
              }
              return
            }
            const row = cursor.value as LegacyTrackRecord
            if (row?.id && row.bytes) {
              const meta: CustomTrackMeta = {
                id: row.id,
                name: row.name,
                mimeType: row.mimeType || "audio/mpeg",
                size: row.size || row.bytes.byteLength,
                addedAt: row.addedAt || Date.now(),
              }
              metaStore.put(meta)
              blobStore.put({ id: row.id, bytes: row.bytes } satisfies StoredTrackBlob)
            }
            cursor.continue()
          }
        }
      }
      request.onsuccess = () => finish(request.result)
      request.onerror = () => finish(null)
      request.onblocked = () => finish(null)
    } catch {
      finish(null)
    }
  })
}

export async function listCustomTracks(): Promise<readonly CustomTrackMeta[]> {
  const db = await openTracksDb()
  if (!db) return []
  return new Promise((resolve) => {
    let settled = false
    const finish = (list: readonly CustomTrackMeta[]) => {
      if (settled) return
      settled = true
      try {
        db.close()
      } catch {
        // Ignore close errors
      }
      resolve(list)
    }
    try {
      const tx = db.transaction(META_STORE, "readonly")
      const req = tx.objectStore(META_STORE).getAll()
      let result: readonly CustomTrackMeta[] = []
      req.onsuccess = () => {
        const rows = (req.result as CustomTrackMeta[] | undefined) ?? []
        result = [...rows].sort((a, b) => b.addedAt - a.addedAt)
      }
      req.onerror = () => finish([])
      tx.oncomplete = () => finish(result)
      tx.onerror = () => finish([])
      tx.onabort = () => finish([])
    } catch {
      finish([])
    }
  })
}

export async function loadCustomTrackBytes(id: string): Promise<{ bytes: ArrayBuffer; mimeType: string } | null> {
  if (!id || id === BUILTIN_TRACK_ID) return null
  const db = await openTracksDb()
  if (!db) return null
  return new Promise((resolve) => {
    let settled = false
    const finish = (value: { bytes: ArrayBuffer; mimeType: string } | null) => {
      if (settled) return
      settled = true
      try {
        db.close()
      } catch {
        // Ignore close errors
      }
      resolve(value)
    }
    try {
      const tx = db.transaction([META_STORE, BLOB_STORE], "readonly")
      let meta: CustomTrackMeta | undefined
      let blob: StoredTrackBlob | undefined
      const metaReq = tx.objectStore(META_STORE).get(id)
      const blobReq = tx.objectStore(BLOB_STORE).get(id)
      metaReq.onsuccess = () => {
        meta = metaReq.result as CustomTrackMeta | undefined
      }
      blobReq.onsuccess = () => {
        blob = blobReq.result as StoredTrackBlob | undefined
      }
      tx.oncomplete = () => {
        if (!blob?.bytes) {
          finish(null)
          return
        }
        finish({ bytes: blob.bytes, mimeType: meta?.mimeType || "audio/mpeg" })
      }
      tx.onerror = () => finish(null)
      tx.onabort = () => finish(null)
    } catch {
      finish(null)
    }
  })
}

export async function saveCustomTrack(input: {
  name: string
  mimeType?: string
  bytes: ArrayBuffer
}): Promise<CustomTrackMeta> {
  if (input.bytes.byteLength === 0) {
    throw new Error("EMPTY_AUDIO")
  }
  if (input.bytes.byteLength > MAX_TRACK_BYTES) {
    throw new Error("AUDIO_TOO_LARGE")
  }
  const db = await openTracksDb()
  if (!db) {
    throw new Error("STORAGE_UNAVAILABLE")
  }
  const meta: CustomTrackMeta = {
    id: `track-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: sanitizeTrackName(input.name),
    mimeType: input.mimeType || "audio/mpeg",
    size: input.bytes.byteLength,
    addedAt: Date.now(),
  }
  return new Promise((resolve, reject) => {
    let settled = false
    const cleanup = () => {
      try {
        db.close()
      } catch {
        // Ignore
      }
    }
    const fail = (err: Error) => {
      if (settled) return
      settled = true
      cleanup()
      reject(err)
    }
    try {
      const tx = db.transaction([META_STORE, BLOB_STORE], "readwrite")
      tx.objectStore(META_STORE).put(meta)
      tx.objectStore(BLOB_STORE).put({ id: meta.id, bytes: input.bytes } satisfies StoredTrackBlob)
      tx.oncomplete = () => {
        if (settled) return
        settled = true
        cleanup()
        resolve(meta)
      }
      tx.onerror = () => fail(new Error("STORAGE_WRITE_FAILED"))
      tx.onabort = () => fail(new Error("STORAGE_WRITE_FAILED"))
    } catch (error) {
      fail(error instanceof Error ? error : new Error("STORAGE_WRITE_FAILED"))
    }
  })
}

export async function deleteCustomTrack(id: string): Promise<void> {
  if (!id || id === BUILTIN_TRACK_ID) return
  const db = await openTracksDb()
  if (!db) throw new Error("STORAGE_UNAVAILABLE")
  return new Promise((resolve, reject) => {
    let settled = false
    const cleanup = () => {
      try {
        db.close()
      } catch {
        // Ignore
      }
    }
    const fail = (err: Error) => {
      if (settled) return
      settled = true
      cleanup()
      reject(err)
    }
    try {
      const tx = db.transaction([META_STORE, BLOB_STORE], "readwrite")
      tx.objectStore(META_STORE).delete(id)
      tx.objectStore(BLOB_STORE).delete(id)
      tx.oncomplete = () => {
        if (settled) return
        settled = true
        cleanup()
        resolve()
      }
      tx.onerror = () => fail(new Error("STORAGE_DELETE_FAILED"))
      tx.onabort = () => fail(new Error("STORAGE_DELETE_FAILED"))
    } catch (error) {
      fail(error instanceof Error ? error : new Error("STORAGE_DELETE_FAILED"))
    }
  })
}

export function deriveTrackNameFromUrl(url: string): string {
  try {
    const parsed = new URL(url)
    const segment = parsed.pathname.split("/").filter(Boolean).pop()
    if (segment) return sanitizeTrackName(decodeURIComponent(segment))
    return sanitizeTrackName(parsed.hostname)
  } catch {
    return "网络音频"
  }
}

export async function downloadAndSaveTrack(
  rawUrl: string,
  http?: Pick<PluginHttpService, "send">,
  signal?: AbortSignal,
): Promise<CustomTrackMeta> {
  const url = rawUrl.trim()
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error("INVALID_URL")
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("INVALID_URL")
  }

  let status: number
  let contentType = ""
  let declaredLength = 0
  let bytes: ArrayBuffer

  if (http) {
    const response = await http.send({
      method: "GET",
      url,
      redirect: "follow",
      responseType: "arraybuffer",
      transport: "direct",
      timeoutMs: 30_000,
      signal,
    })
    status = response.status
    const rawCt = response.headers["content-type"] ?? response.headers["Content-Type"]
    contentType = Array.isArray(rawCt) ? (rawCt[0] ?? "") : (rawCt ?? "")
    const rawLen = response.headers["content-length"] ?? response.headers["Content-Length"]
    declaredLength = Number(Array.isArray(rawLen) ? rawLen[0] : rawLen) || 0
    if (status < 200 || status >= 300) {
      throw new Error(`HTTP_${status}`)
    }
    if (declaredLength > MAX_TRACK_BYTES) {
      throw new Error("AUDIO_TOO_LARGE")
    }
    if (isDisallowedContentType(contentType)) {
      throw new Error("NOT_AUDIO_URL")
    }
    bytes = await response.arrayBuffer()
  } else {
    const response = await fetch(url, { signal })
    status = response.status
    if (!response.ok) {
      throw new Error(`HTTP_${status}`)
    }
    contentType = response.headers.get("content-type") ?? ""
    declaredLength = Number(response.headers.get("content-length")) || 0
    if (declaredLength > MAX_TRACK_BYTES) {
      throw new Error("AUDIO_TOO_LARGE")
    }
    if (isDisallowedContentType(contentType)) {
      throw new Error("NOT_AUDIO_URL")
    }
    bytes = await response.arrayBuffer()
  }

  if (bytes.byteLength < 1024) {
    throw new Error("EMPTY_AUDIO")
  }
  if (bytes.byteLength > MAX_TRACK_BYTES) {
    throw new Error("AUDIO_TOO_LARGE")
  }

  return saveCustomTrack({
    name: deriveTrackNameFromUrl(url),
    mimeType: contentType.startsWith("audio/") ? contentType.split(";")[0] : "audio/mpeg",
    bytes,
  })
}
