import { useId } from "react"
import {
  YSU_CARD_ART_BOLD_PATH,
  YSU_CARD_ART_SOFT_PATH,
  YSU_CARD_OFFICIAL_HEADER_PATH,
} from "./campus-card-paths"

export interface YsuCampusCardProps {
  readonly name?: string
  readonly studentId?: string
  readonly department?: string
  readonly avatarUrl?: string | null
  readonly identityLabel?: string
  readonly className?: string
  readonly onAvatarClick?: () => void
}

const YSU_BLUE_DEEP = "#18599F"
const YSU_BLUE_MAIN = "#216FB9"
const YSU_BLUE_SOFT = "#5D9ED7"
const SANS_FONT =
  '"PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Microsoft YaHei", system-ui, sans-serif'

/**
 * 1:1 ISO/IEC 7810 ID-1 (85.6mm x 54mm) vector template of the Yanshan University
 * student campus card using official YSU VI emblem, calligraphy title & motto,
 * dynamic student metadata slots, ID photo area, and bottom architectural ink linework.
 */
export function YsuCampusCardSvg({
  name,
  studentId,
  department,
  avatarUrl,
  identityLabel = "学生",
  className,
  onAvatarClick,
}: YsuCampusCardProps) {
  const uid = useId().replace(/:/g, "")
  const baseGradId = `${uid}-base`
  const sheenGradId = `${uid}-sheen`
  const photoGradId = `${uid}-photo`
  const cardClipId = `${uid}-card-clip`
  const photoClipId = `${uid}-photo-clip`
  const metaClipId = `${uid}-meta-clip`

  const displayName = name?.trim() || "—"
  const badgeInitials = name?.trim() ? name.trim().slice(-2) : ""
  const displayId = studentId?.trim() || "—"
  const displayDepartment = department?.trim() || "—"
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 856 540"
      role="img"
      aria-label={`燕山大学校园卡 ${displayName}`}
      className={className}
      style={{ display: "block", width: "100%", height: "auto" }}
    >
      <defs>
        <linearGradient id={baseGradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="62%" stopColor="#FAFCFE" />
          <stop offset="100%" stopColor="#EFF4FA" />
        </linearGradient>

        <linearGradient id={sheenGradId} x1="6%" y1="0%" x2="90%" y2="100%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.68" />
          <stop offset="30%" stopColor="#FFFFFF" stopOpacity="0.1" />
          <stop offset="58%" stopColor="#D8E8F8" stopOpacity="0" />
          <stop offset="100%" stopColor="#CCE0F5" stopOpacity="0.16" />
        </linearGradient>

        <linearGradient id={photoGradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#EFF6FD" />
          <stop offset="100%" stopColor="#DFECF9" />
        </linearGradient>

        <clipPath id={cardClipId}>
          <rect x="0" y="0" width="856" height="540" rx="28" ry="28" />
        </clipPath>

        <clipPath id={photoClipId}>
          <rect x="602" y="156" width="176" height="176" rx="24" ry="24" />
        </clipPath>
        <clipPath id={metaClipId}>
          <rect x="64" y="156" width="516" height="214" />
        </clipPath>
      </defs>

      <g clipPath={`url(#${cardClipId})`}>
        {/* Pearl-white PVC card base */}
        <rect x="0" y="0" width="856" height="540" fill={`url(#${baseGradId})`} />
        <rect x="0" y="0" width="856" height="540" fill={`url(#${sheenGradId})`} />

        {/* ==================== OFFICIAL YSU VI HEADER (EMBLEM + TITLE + MOTTO) ==================== */}
        <g aria-hidden="true">
          <path d={YSU_CARD_OFFICIAL_HEADER_PATH} fill={YSU_BLUE_DEEP} fillRule="evenodd" />

          {/* Vertical header divider */}
          <line
            x1="376"
            y1="50"
            x2="376"
            y2="106"
            stroke={YSU_BLUE_DEEP}
            strokeWidth="2.1"
            strokeLinecap="round"
            opacity="0.86"
          />

          {/* Role label: 学生 */}
          <text
            x="408"
            y="91"
            fill={YSU_BLUE_MAIN}
            fontSize="33"
            fontWeight="600"
            letterSpacing="3.5"
            fontFamily={SANS_FONT}
          >
            {identityLabel}
          </text>
        </g>

        {/* ==================== BOTTOM ARCHITECTURAL INK ARTWORK ==================== */}
        <g aria-hidden="true">
          {/* Soft ink layer: pine needles, masonry lines, fine pen shading */}
          <path
            d={YSU_CARD_ART_SOFT_PATH}
            fill={YSU_BLUE_SOFT}
            fillOpacity="0.54"
            fillRule="evenodd"
          />
          {/* Bold ink layer: stone wall calligraphy, four-pillar gate & foliage */}
          <path
            d={YSU_CARD_ART_BOLD_PATH}
            fill={YSU_BLUE_MAIN}
            fillOpacity="0.96"
            fillRule="evenodd"
          />
          {/* Clean vector restoration of Pillar 3 top cap where reference photo had a mosaic edge */}
          <path
            d="M645 384 L645 365 L666 361 L681 366 L681 386 M666 361 L666 385 M645 374 L681 374"
            fill="none"
            stroke={YSU_BLUE_MAIN}
            strokeWidth="1.45"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>

        {/* ==================== MIDDLE IDENTITY AREA ==================== */}
        <g clipPath={`url(#${metaClipId})`} fontFamily={SANS_FONT} fill="#252B33">
          {/* Row 1: 姓 名 */}
          <text x="72" y="210" fontSize="29" fontWeight="400" letterSpacing="1">
            <tspan>姓</tspan>
            <tspan dx="18">名：</tspan>
          </text>
          <text x="196" y="210" fontSize="29" fontWeight="500">
            {displayName}
          </text>

          {/* Row 2: 学 号 */}
          <text x="72" y="270" fontSize="29" fontWeight="400" letterSpacing="1">
            <tspan>学</tspan>
            <tspan dx="18">号：</tspan>
          </text>
          <text
            x="196"
            y="270"
            fontSize="27.5"
            fontWeight="400"
            letterSpacing="0.3"
            style={{ fontVariantNumeric: "tabular-nums" }}
          >
            {displayId}
          </text>

          {/* Row 3: 院 系 */}
          <text x="72" y="330" fontSize="29" fontWeight="400" letterSpacing="1">
            <tspan>院</tspan>
            <tspan dx="18">系：</tspan>
          </text>
          <text x="196" y="330" fontSize="27.5" fontWeight="400">
            {displayDepartment}
          </text>
        </g>

        {/* ==================== RIGHT 1:1 SQUARE AVATAR BADGE ==================== */}
        <g
          onClick={onAvatarClick}
          style={onAvatarClick ? { cursor: "pointer" } : undefined}
          role={onAvatarClick ? "button" : undefined}
          aria-label={onAvatarClick ? "设置自定义头像" : undefined}
        >
          <g clipPath={`url(#${photoClipId})`}>
            {avatarUrl ? (
              <image
                href={avatarUrl}
                x="602"
                y="156"
                width="176"
                height="176"
                preserveAspectRatio="xMidYMid slice"
              />
            ) : (
              <g aria-hidden="true">
                <rect x="602" y="156" width="176" height="176" fill={`url(#${photoGradId})`} />
                {/* Subtle YSU seal concentric watermark */}
                <circle
                  cx="690"
                  cy="244"
                  r="64"
                  fill="none"
                  stroke={YSU_BLUE_MAIN}
                  strokeOpacity="0.16"
                  strokeWidth="2.2"
                />
                <circle
                  cx="690"
                  cy="244"
                  r="48"
                  fill="none"
                  stroke={YSU_BLUE_MAIN}
                  strokeOpacity="0.13"
                  strokeWidth="1.6"
                  strokeDasharray="6 6"
                />
                {badgeInitials ? (
                  <text
                    x="690"
                    y="259"
                    textAnchor="middle"
                    fontSize="44"
                    fontWeight="700"
                    letterSpacing="2"
                    fill={YSU_BLUE_DEEP}
                    fontFamily={SANS_FONT}
                  >
                    {badgeInitials}
                  </text>
                ) : (
                  <g fill="none" stroke={YSU_BLUE_MAIN} strokeWidth="4.2" strokeLinecap="round">
                    <circle cx="690" cy="224" r="24" />
                    <path d="M648 294 C652 268, 668 258, 690 258 C712 258, 728 268, 732 294" />
                  </g>
                )}
              </g>
            )}
          </g>
          <rect
            x="602"
            y="156"
            width="176"
            height="176"
            rx="24"
            ry="24"
            fill="none"
            stroke={YSU_BLUE_MAIN}
            strokeOpacity={avatarUrl ? "0.14" : "0.22"}
            strokeWidth="1.5"
          />
        </g>

        {/* Crisp inner PVC bevel highlight */}
        <rect
          x="1"
          y="1"
          width="854"
          height="538"
          rx="27"
          ry="27"
          fill="none"
          stroke="#DCE6F2"
          strokeWidth="1.5"
        />
      </g>
    </svg>
  )
}
