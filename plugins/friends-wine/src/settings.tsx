import { Check, Download, Music2, Trash2, Upload, Volume2, VolumeX } from "lucide-react"
import {
  defineDictionary,
  type PluginHttpService,
  type PluginSettingsService,
  type PluginSlotService,
} from "@orahako/sdk"
import { useCallback, useEffect, useRef, useState } from "react"
import type { JellyIntensity } from "./melody"
import type { friendsWineStore } from "./store"
import {
  BUILTIN_TRACK_ID,
  deleteCustomTrack,
  downloadAndSaveTrack,
  formatTrackSize,
  listCustomTracks,
  MAX_TRACK_BYTES,
  saveCustomTrack,
  type CustomTrackMeta,
} from "./track-library"

export const friendsWineSettingsId = "kindness-friends-wine"

export const friendsWineDictionary = defineDictionary({
  zh: {
    title: "Q弹朋友的酒",
    description: "让各主题下的课表、盒子、顶栏与文字跟随《朋友的酒》或任意自定义歌曲实时 Q 弹摇摆",
    enabled: "开启 Q 弹动效",
    enabledHelp: "自动适配默认界面、今日校园界面及各类自定义主题，仅做轻量弹性形变。",
    sound: "开启音乐声音",
    soundHelp: "默认静音；开启后播放所选曲目，并用实时低频鼓点与人声频谱驱动 Q 弹节奏。",
    spin: "开启 3D 立体旋转",
    spinHelp: "默认关闭；开启后课表、卡片与顶栏按钮会带透视立体感随鼓点在 X/Y 轴弹性旋转，弹窗与设置页保持稳定。",
    spinSync: "课表与卡片同步旋转",
    spinSyncHelp: "开启后课表内所有课程块与卡片整齐同步转向；关闭则改为 A/B/C 错峰波浪旋转。",
    spinTilt: "3D 倾角幅度",
    spinSpeed: "旋转速度",
    volume: "音乐音量",
    intensity: "Q 弹强度",
    intensitySoft: "微弹",
    intensityClassic: "经典 Q 弹",
    intensityParty: "狂欢果冻",
    tracksTitle: "曲库与自适应其他歌曲",
    tracksHelp: "任意导入或下载的歌曲都会自动识别鼓点与 BPM，实时自适应 Q 弹与旋转。",
    builtinTrack: "《朋友的酒》DJ 人声版",
    builtinSub: "内置 · 活跃黑江乐 (BV1hXbN6VEKV) · 130 BPM",
    customSub: "自适应节拍",
    importLocal: "从本地导入音频",
    downloadPlaceholder: "粘贴音频直链 (mp3 / m4a / ogg / wav)",
    downloadBtn: "下载",
    downloading: "下载中…",
    importing: "导入中…",
    importedOk: "已导入并切换，打开音乐开关即可自适应 Q 弹！",
    deletedOk: "已移除该歌曲。",
    errInvalidUrl: "请输入有效的 http/https 音频链接。",
    errTooLarge: "音频超过 25 MB 限制，请换一首小一点的文件。",
    errNotAudio: "该链接返回的是网页而不是音频文件，请先下载到本地再点「从本地导入音频」。",
    errDownload: "直链下载失败（可能是跨域或防盗链），建议先用浏览器下载后点「从本地导入音频」。",
    errImport: "音频读取失败，请确认文件格式为 MP3 / M4A / WAV / OGG。",
    errDelete: "删除失败，请稍后重试。",
    deleteTrack: "删除歌曲",
    headerToggle: "顶栏快捷声音开关",
    headerToggleHelp: "在页面右上角显示小喇叭按钮，随时一键开关音乐。",
    reset: "恢复默认设置",
    muteLabel: "关闭 Q 弹音乐",
    unmuteLabel: "开启 Q 弹音乐",
  },
  en: {
    title: "Bouncy Friends' Wine",
    description: "Make schedules, cards, headers, and text bounce like jelly to Friends' Wine or any custom song",
    enabled: "Enable jelly bounce",
    enabledHelp: "Automatically adapts to any shell or theme using lightweight non-destructive CSS transforms.",
    sound: "Play music audio",
    soundHelp: "Muted by default. Turn on to play the selected track with real-time kick & vocal spectrum sync.",
    spin: "Enable 3D stereo spin",
    spinHelp: "Off by default. Spins schedule blocks, cards, and header buttons in 3D perspective around X/Y axes on the beat.",
    spinSync: "Sync schedule & card rotation",
    spinSyncHelp: "Keep all schedule blocks and cards rotating in unison; turn off for staggered A/B/C waves.",
    spinTilt: "3D tilt angle",
    spinSpeed: "Spin speed",
    volume: "Music volume",
    intensity: "Bounce intensity",
    intensitySoft: "Gentle",
    intensityClassic: "Classic Jelly",
    intensityParty: "Party Wobble",
    tracksTitle: "Tracks & Adaptive Custom Songs",
    tracksHelp: "Imported or downloaded songs automatically detect kicks & BPM for adaptive jelly bounce and spin.",
    builtinTrack: "Friends' Wine (Vocal DJ)",
    builtinSub: "Built-in · BV1hXbN6VEKV · 130 BPM",
    customSub: "Adaptive BPM",
    importLocal: "Import local audio",
    downloadPlaceholder: "Paste direct audio URL (mp3 / m4a / ogg / wav)",
    downloadBtn: "Download",
    downloading: "Downloading…",
    importing: "Importing…",
    importedOk: "Saved and selected! Turn on audio to bounce adaptively.",
    deletedOk: "Track removed.",
    errInvalidUrl: "Please enter a valid http/https audio URL.",
    errTooLarge: "Audio exceeds the 25 MB limit.",
    errNotAudio: "URL returned a web page instead of audio. Save it locally and use Import local audio.",
    errDownload: "Direct download failed (CORS or hotlink blocked). Download it first and import locally.",
    errImport: "Could not read audio file. Try MP3, M4A, WAV, or OGG.",
    errDelete: "Failed to remove track. Please try again.",
    deleteTrack: "Delete track",
    headerToggle: "Show quick sound toggle in header",
    headerToggleHelp: "Places a subtle speaker button in the top bar for one-tap audio toggling.",
    reset: "Restore defaults",
    muteLabel: "Mute jelly music",
    unmuteLabel: "Play jelly music",
  },
})

type StoreHandle = ReturnType<typeof friendsWineStore.create>

const INTENSITY_OPTIONS: readonly { value: JellyIntensity; key: "intensitySoft" | "intensityClassic" | "intensityParty" }[] = [
  { value: "soft", key: "intensitySoft" },
  { value: "classic", key: "intensityClassic" },
  { value: "party", key: "intensityParty" },
]

export function registerFriendsWineSettings(
  settings: PluginSettingsService,
  store: StoreHandle,
  http?: Pick<PluginHttpService, "send">,
) {
  settings.registerCategory(
    {
      id: friendsWineSettingsId,
      title: friendsWineDictionary.zh.title,
      titleKey: "title",
      description: friendsWineDictionary.zh.description,
      descriptionKey: "description",
      icon: Music2,
      dictionary: friendsWineDictionary,
      store,
      inject: () => ({ hooks: { hydrated: store.hydrated } }),
    },
    function FriendsWineSettingsPanel({ t, useStore, useHydrated, actions }) {
      const state = useStore((s) => s)
      const ready = useHydrated()
      const fileInputRef = useRef<HTMLInputElement | null>(null)
      const disposedRef = useRef(false)
      const downloadAbortRef = useRef<AbortController | null>(null)
      const [tracks, setTracks] = useState<readonly CustomTrackMeta[]>([])
      const [downloadUrl, setDownloadUrl] = useState("")
      const [busy, setBusy] = useState<"import" | "download" | null>(null)
      const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null)

      const refreshTracks = useCallback(async () => {
        const list = await listCustomTracks()
        if (!disposedRef.current) setTracks(list)
      }, [])

      useEffect(() => {
        disposedRef.current = false
        void listCustomTracks().then((list) => {
          if (!disposedRef.current) setTracks(list)
        })
        return () => {
          disposedRef.current = true
          downloadAbortRef.current?.abort()
          downloadAbortRef.current = null
        }
      }, [])

      const handleFilePick = async (file: File | undefined) => {
        if (!file) return
        if (file.size > MAX_TRACK_BYTES) {
          setNotice({ kind: "err", text: t("errTooLarge") })
          if (fileInputRef.current) fileInputRef.current.value = ""
          return
        }
        setBusy("import")
        setNotice(null)
        try {
          const bytes = await file.arrayBuffer()
          if (disposedRef.current) return
          const saved = await saveCustomTrack({
            name: file.name,
            mimeType: file.type || "audio/mpeg",
            bytes,
          })
          if (disposedRef.current) return
          await refreshTracks()
          if (disposedRef.current) return
          actions.setActiveTrackId(saved.id)
          setNotice({ kind: "ok", text: t("importedOk") })
        } catch (error) {
          if (disposedRef.current) return
          const code = error instanceof Error ? error.message : ""
          setNotice({
            kind: "err",
            text: code === "AUDIO_TOO_LARGE" ? t("errTooLarge") : t("errImport"),
          })
        } finally {
          if (!disposedRef.current) setBusy(null)
          if (fileInputRef.current) fileInputRef.current.value = ""
        }
      }

      const handleDownload = async () => {
        if (!downloadUrl.trim() || busy) return
        downloadAbortRef.current?.abort()
        const controller = new AbortController()
        downloadAbortRef.current = controller
        setBusy("download")
        setNotice(null)
        try {
          const saved = await downloadAndSaveTrack(downloadUrl, http, controller.signal)
          if (disposedRef.current || controller.signal.aborted) return
          await refreshTracks()
          if (disposedRef.current || controller.signal.aborted) return
          actions.setActiveTrackId(saved.id)
          setDownloadUrl("")
          setNotice({ kind: "ok", text: t("importedOk") })
        } catch (error) {
          if (disposedRef.current || controller.signal.aborted) return
          const code = error instanceof Error ? error.message : ""
          const key =
            code === "INVALID_URL"
              ? "errInvalidUrl"
              : code === "AUDIO_TOO_LARGE"
                ? "errTooLarge"
                : code === "NOT_AUDIO_URL"
                  ? "errNotAudio"
                  : "errDownload"
          setNotice({ kind: "err", text: t(key) })
        } finally {
          if (downloadAbortRef.current === controller) downloadAbortRef.current = null
          if (!disposedRef.current) setBusy(null)
        }
      }

      const handleDelete = async (id: string) => {
        try {
          await deleteCustomTrack(id)
          if (disposedRef.current) return
          if (state.activeTrackId === id) {
            actions.setActiveTrackId(BUILTIN_TRACK_ID)
          }
          await refreshTracks()
          if (!disposedRef.current) setNotice({ kind: "ok", text: t("deletedOk") })
        } catch {
          if (!disposedRef.current) setNotice({ kind: "err", text: t("errDelete") })
        }
      }

      return (
        <div className="fw-settings" data-fw-ignore="">
          <div className="fw-settings-card" data-fw-ignore="">
            <label className="fw-settings-row">
              <span>
                <strong>{t("enabled")}</strong>
                <small>{t("enabledHelp")}</small>
              </span>
              <input
                type="checkbox"
                className="fw-switch"
                checked={state.enabled}
                disabled={!ready}
                onChange={(e) => actions.setEnabled(e.currentTarget.checked)}
              />
            </label>

            <label className="fw-settings-row">
              <span>
                <strong>{t("sound")}</strong>
                <small>{t("soundHelp")}</small>
              </span>
              <input
                type="checkbox"
                className="fw-switch"
                checked={state.soundEnabled}
                disabled={!ready || !state.enabled}
                onChange={(e) => actions.setSoundEnabled(e.currentTarget.checked)}
              />
            </label>

            <label className="fw-settings-row">
              <span>
                <strong>{t("spin")}</strong>
                <small>{t("spinHelp")}</small>
              </span>
              <input
                type="checkbox"
                className="fw-switch"
                checked={state.spinEnabled}
                disabled={!ready || !state.enabled}
                onChange={(e) => actions.setSpinEnabled(e.currentTarget.checked)}
              />
            </label>

            {state.spinEnabled && state.enabled && (
              <>
                <label className="fw-settings-row">
                  <span>
                    <strong>{t("spinSync")}</strong>
                    <small>{t("spinSyncHelp")}</small>
                  </span>
                  <input
                    type="checkbox"
                    className="fw-switch"
                    checked={state.spinSync ?? true}
                    disabled={!ready}
                    onChange={(e) => actions.setSpinSync(e.currentTarget.checked)}
                  />
                </label>

                <label className="fw-volume">
                  <span>
                    <span>{t("spinTilt")}</span>
                    <strong>{state.spinTilt ?? 8}°</strong>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={24}
                    step={2}
                    value={state.spinTilt ?? 8}
                    disabled={!ready}
                    aria-label={t("spinTilt")}
                    onChange={(e) => actions.setSpinTilt(e.currentTarget.valueAsNumber)}
                  />
                </label>

                <label className="fw-volume">
                  <span>
                    <span>{t("spinSpeed")}</span>
                    <strong>{state.spinSpeed ?? 100}%</strong>
                  </span>
                  <input
                    type="range"
                    min={50}
                    max={200}
                    step={10}
                    value={state.spinSpeed ?? 100}
                    disabled={!ready}
                    aria-label={t("spinSpeed")}
                    onChange={(e) => actions.setSpinSpeed(e.currentTarget.valueAsNumber)}
                  />
                </label>
              </>
            )}

            {state.soundEnabled && state.enabled && (
              <label className="fw-volume">
                <span>
                  <span>{t("volume")}</span>
                  <strong>{state.volume}%</strong>
                </span>
                <input
                  type="range"
                  min={5}
                  max={100}
                  step={5}
                  value={state.volume}
                  disabled={!ready}
                  aria-label={t("volume")}
                  onChange={(e) => actions.setVolume(e.currentTarget.valueAsNumber)}
                />
              </label>
            )}
          </div>

          <div className="fw-settings-card" data-fw-ignore="">
            <div className="fw-card-head">
              <strong>{t("tracksTitle")}</strong>
              <small>{t("tracksHelp")}</small>
            </div>

            <div className="fw-track-list" role="radiogroup" aria-label={t("tracksTitle")}>
              <button
                type="button"
                className="fw-track-item"
                data-fw-ignore=""
                aria-checked={state.activeTrackId === BUILTIN_TRACK_ID}
                role="radio"
                disabled={!ready}
                onClick={() => actions.setActiveTrackId(BUILTIN_TRACK_ID)}
              >
                <span className="fw-track-info">
                  <strong>{t("builtinTrack")}</strong>
                  <small>{t("builtinSub")}</small>
                </span>
                {state.activeTrackId === BUILTIN_TRACK_ID && <Check size={18} aria-hidden="true" />}
              </button>

              {tracks.map((track) => {
                const selected = state.activeTrackId === track.id
                return (
                  <div key={track.id} className="fw-track-row" data-fw-ignore="">
                    <button
                      type="button"
                      className="fw-track-item"
                      data-fw-ignore=""
                      aria-checked={selected}
                      role="radio"
                      disabled={!ready}
                      onClick={() => actions.setActiveTrackId(track.id)}
                    >
                      <span className="fw-track-info">
                        <strong>{track.name}</strong>
                        <small>{`${t("customSub")} · ${formatTrackSize(track.size)}`}</small>
                      </span>
                      {selected && <Check size={18} aria-hidden="true" />}
                    </button>
                    <button
                      type="button"
                      className="fw-track-del"
                      data-fw-ignore=""
                      aria-label={t("deleteTrack")}
                      onClick={() => void handleDelete(track.id)}
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  </div>
                )
              })}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*,.mp3,.m4a,.wav,.ogg,.flac,.aac"
              style={{ display: "none" }}
              onChange={(e) => void handleFilePick(e.currentTarget.files?.[0])}
            />

            <button
              type="button"
              className="fw-import-btn"
              data-fw-ignore=""
              disabled={!ready || busy !== null}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={16} aria-hidden="true" />
              <span>{busy === "import" ? t("importing") : t("importLocal")}</span>
            </button>

            <div className="fw-download-row" data-fw-ignore="">
              <input
                type="url"
                className="fw-url-input"
                placeholder={t("downloadPlaceholder")}
                value={downloadUrl}
                disabled={!ready || busy !== null}
                onChange={(e) => setDownloadUrl(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleDownload()
                }}
              />
              <button
                type="button"
                className="fw-download-btn"
                data-fw-ignore=""
                disabled={!ready || busy !== null || !downloadUrl.trim()}
                onClick={() => void handleDownload()}
              >
                <Download size={15} aria-hidden="true" />
                <span>{busy === "download" ? t("downloading") : t("downloadBtn")}</span>
              </button>
            </div>

            {notice && (
              <p className="fw-notice" data-kind={notice.kind} data-fw-ignore="">
                {notice.text}
              </p>
            )}
          </div>

          <div className="fw-settings-card" data-fw-ignore="">
            <strong>{t("intensity")}</strong>
            <div className="fw-intensity-group" role="group" aria-label={t("intensity")}>
              {INTENSITY_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className="fw-intensity-btn"
                  data-fw-ignore=""
                  aria-pressed={state.intensity === opt.value}
                  disabled={!ready || !state.enabled}
                  onClick={() => actions.setIntensity(opt.value)}
                >
                  {t(opt.key)}
                </button>
              ))}
            </div>
          </div>

          <div className="fw-settings-card" data-fw-ignore="">
            <label className="fw-settings-row">
              <span>
                <strong>{t("headerToggle")}</strong>
                <small>{t("headerToggleHelp")}</small>
              </span>
              <input
                type="checkbox"
                className="fw-switch"
                checked={state.showHeaderToggle}
                disabled={!ready}
                onChange={(e) => actions.setShowHeaderToggle(e.currentTarget.checked)}
              />
            </label>
          </div>

          <button
            type="button"
            className="fw-reset-btn"
            data-fw-ignore=""
            disabled={!ready}
            onClick={actions.reset}
          >
            {t("reset")}
          </button>
        </div>
      )
    },
  )
}

export function registerFriendsWineHeaderToggle(slots: PluginSlotService, store: StoreHandle) {
  slots.inject("shell.header.actions", () =>
    slots.register(
      {
        id: "friends-wine-sound-toggle",
        slot: "shell.header.actions",
        order: 90,
        dictionary: friendsWineDictionary,
        store,
      },
      function FriendsWineHeaderButton({ t, useStore, actions }) {
        const enabled = useStore((s) => s.enabled)
        const soundEnabled = useStore((s) => s.soundEnabled)
        const showHeaderToggle = useStore((s) => s.showHeaderToggle)
        if (!showHeaderToggle || !enabled) return null
        return (
          <button
            type="button"
            className="fw-header-btn"
            data-sound={soundEnabled ? "on" : "off"}
            data-active={enabled ? "on" : "off"}
            aria-label={t(soundEnabled ? "muteLabel" : "unmuteLabel")}
            aria-pressed={soundEnabled}
            onClick={() => actions.toggleSound()}
          >
            {soundEnabled ? <Volume2 size={20} aria-hidden="true" /> : <VolumeX size={20} aria-hidden="true" />}
          </button>
        )
      },
    ),
  )
}
