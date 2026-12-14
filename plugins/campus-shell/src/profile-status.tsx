import { Pencil, Plus } from "lucide-react"
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@orahako/ui-primitives"
import { useId, useState } from "react"
import type { CampusTranslator } from "./dictionary"
import statusArt from "./icon-art/profile-status.webp"

const profileStatusLimit = 40

export function ProfileStatus({ value, save, ready, t }: {
  value: string
  save: (value: string) => void
  ready: boolean
  t: CampusTranslator
}) {
  const titleId = useId()
  const inputId = useId()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState("")
  const commit = (text: string) => {
    save(text.trim())
    setOpen(false)
  }

  return <section className="kc-profile-status" aria-labelledby={titleId}>
    <img className="kc-profile-status-art" src={statusArt} alt="" width={219} height={148} />
    <h2 id={titleId}>{t("status.title")}</h2>
    <Dialog open={open} onOpenChange={(next) => {
      if (next) setDraft(value)
      setOpen(next)
    }}>
      <DialogTrigger asChild>
        <button className="kc-profile-status-trigger" type="button" disabled={!ready} aria-label={value ? `${t("status.edit")} · ${value}` : undefined}>
          {value ? <><span>{value}</span><Pencil size={16} aria-hidden="true" /></> : <><Plus size={18} aria-hidden="true" /><span>{t("status.add")}</span></>}
        </button>
      </DialogTrigger>
      <DialogContent className="kc-campus-dialog" showCloseButton={false} aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t("status.edit")}</DialogTitle></DialogHeader>
        <form className="kc-status-form" onSubmit={(event) => { event.preventDefault(); if (draft.trim()) commit(draft) }}>
          <label htmlFor={inputId}>{t("status.add")}</label>
          <input id={inputId} value={draft} maxLength={profileStatusLimit} onChange={(event) => setDraft(event.target.value)} />
          <DialogFooter>
            {value && <button type="button" className="kc-action kc-action-link" onClick={() => commit("")}>{t("status.clear")}</button>}
            <DialogClose asChild><button type="button" className="kc-action">{t("shell.cancel")}</button></DialogClose>
            <button type="submit" className="kc-action kc-action-primary" disabled={!draft.trim()}>{t("status.save")}</button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </section>
}
