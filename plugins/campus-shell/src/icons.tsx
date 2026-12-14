import type { ReactNode } from "react"
import assessmentArt from "./icon-art/assessment.png"
import campusCardArt from "./icon-art/card.png"
import laborArt from "./icon-art/labor.png"
import librarySeatArt from "./icon-art/library-seat.png"
import paymentArt from "./icon-art/payment.png"
import studentRecordArt from "./icon-art/student.png"
import teachingArt from "./icon-art/teaching.png"
import timetableArt from "./icon-art/timetable.png"
import teachingProfileArt from "./icon-art/teaching-profile.png"
import todayIdle from "./icon-art/nav-today-idle.png"
import todayActive from "./icon-art/nav-today-active.png"
import messagesIdle from "./icon-art/nav-messages-idle.png"
import messagesActive from "./icon-art/nav-messages-active.png"
import servicesIdle from "./icon-art/nav-services-idle.png"
import servicesActive from "./icon-art/nav-services-active.png"
import campusIdle from "./icon-art/nav-campus-idle.png"
import campusActive from "./icon-art/nav-campus-active.png"
import profileIdle from "./icon-art/nav-profile-idle.png"
import profileActive from "./icon-art/nav-profile-active.png"

export const tabArtwork = {
  today: { idle: todayIdle, active: todayActive },
  messages: { idle: messagesIdle, active: messagesActive },
  services: { idle: servicesIdle, active: servicesActive },
  campus: { idle: campusIdle, active: campusActive },
  profile: { idle: profileIdle, active: profileActive },
} as const

function referenceIcon(src: string, defaultSize: number, tile = false) {
  return function ReferenceIcon({ size = defaultSize, className }: { size?: number; className?: string }) {
    return <img alt="" src={src} width={size} height={size} className={className} data-reference-tile={tile || undefined} />
  }
}

export const TeachingIcon = referenceIcon(teachingArt, 43, true)
export const PaymentIcon = referenceIcon(paymentArt, 43, true)
export const CampusCardIcon = referenceIcon(campusCardArt, 43, true)
export const StudentRecordIcon = referenceIcon(studentRecordArt, 43, true)
export const AssessmentIcon = referenceIcon(assessmentArt, 43, true)
export const LaborIcon = referenceIcon(laborArt, 43, true)
export const LibrarySeatIcon = referenceIcon(librarySeatArt, 43, true)
export const TimetableIcon = referenceIcon(timetableArt, 23)
export const TeachingProfileIcon = referenceIcon(teachingProfileArt, 23)
function academicIcon(name: string, artwork: ReactNode, defaultSize = 40) {
  return function AcademicIcon({ size = defaultSize, className }: { size?: number; className?: string }) {
    return <svg className={className} width={size} height={size} viewBox="0 0 40 40" data-academic-icon={name} aria-hidden="true">{artwork}</svg>
  }
}

export const MoreIcon = academicIcon("more-outline", <g fill="none" stroke="#252733" strokeWidth="2.6">
  <rect x="4" y="4" width="12" height="12" rx="2" /><rect x="24" y="4" width="12" height="12" rx="2" />
  <rect x="4" y="24" width="12" height="12" rx="2" /><rect x="24" y="24" width="12" height="12" rx="2" />
</g>, 24)

export const GradesIcon = academicIcon("grades", <>
  <rect x="3" y="3" width="28" height="33" rx="3" fill="#e96965" />
  <path d="m8.5 20 3.3-9 3.4 9m-5.6-3h4.5m6.3-7v6m-3-3h6" fill="none" stroke="white" strokeWidth="1.8" strokeLinecap="round" />
  <circle cx="27" cy="26" r="7.3" fill="#e96965" stroke="white" strokeWidth="2.4" />
  <path d="m32.2 31.2 5 5" stroke="#e96965" strokeWidth="3.3" strokeLinecap="round" />
</>)

export const EvaluationIcon = academicIcon("evaluation", <path fill="#49bbab" d="M4 16h7v20H4zm10 20V16L24 4c2.2-2.7 5.4-.6 4.5 2.5L26 14h7.5c2.7 0 4.4 2 3.8 4.6l-3 13.1a5.3 5.3 0 0 1-5.2 4.3z" />)

export const TrainingPlanIcon = academicIcon("training", <>
  <rect x="3" y="3" width="28" height="33" rx="3" fill="#369bd6" />
  <path d="m8 12 9-4 9 4-9 4zm3 4 6 2.7L23 16v4c-3.8 2.5-8.2 2.5-12 0z" fill="white" />
  <circle cx="27" cy="26" r="7.3" fill="#369bd6" stroke="white" strokeWidth="2.4" />
  <path d="m32.2 31.2 5 5" stroke="#369bd6" strokeWidth="3.3" strokeLinecap="round" />
</>)

export const SchoolScheduleIcon = academicIcon("school", <>
  <rect x="3" y="8" width="31" height="28" rx="3" fill="#d79542" />
  <path d="M4 16h29M12 6v6m13-6v6" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" />
  <path d="M9 21h4v4H9zm8 0h4v4h-4zm8 0h4v4h-4zM9 29h4v4H9zm8 0h4v4h-4z" fill="white" />
  <circle cx="31" cy="30.5" r="7" fill="#d79542" stroke="white" strokeWidth="1.6" />
  <path d="m26.8 30 4.2-3.2 4.2 3.2m-7 0v3.6h5.6V30" fill="none" stroke="white" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
</>)

export const ExamsIcon = academicIcon("exams", <>
  <path d="M5 31V22L24 3a2.8 2.8 0 0 1 4 0l7 7a2.8 2.8 0 0 1 0 4L16 33H7a2 2 0 0 1-2-2z" fill="#516ad8" />
  <path d="M5 37h30" stroke="#516ad8" strokeWidth="3" strokeLinecap="round" />
</>)

export const TeachingMoreIcon = academicIcon("more", <g fill="#ec9a49">
  <rect x="4" y="4" width="14" height="14" rx="4" /><rect x="22" y="4" width="14" height="14" rx="4" />
  <rect x="4" y="22" width="14" height="14" rx="4" /><rect x="22" y="22" width="14" height="14" rx="4" />
</g>)

export const TeachingInfoIcon = academicIcon("personal-info", <g fill="none" stroke="#d86065" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
  <path d="M25 7H6v28h28V18M11 16h10m-10 7h13m-13 6h8M25 19l10-13" />
</g>, 25)

export const TeachingLanguageIcon = academicIcon("language", <g fill="none" stroke="#d69842" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
  <rect x="5" y="5" width="30" height="30" rx="3" /><path d="M17 14h-6v12h6m-6-6h5m7 6V14l6 12V14" />
</g>, 25)

export function MessageGroupsIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 6h16M10 10h10M10 14h10M4 18h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="m4 9.5 4.2 2.5L4 14.5v-5Z" fill="currentColor" />
    </svg>
  )
}
