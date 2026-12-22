import { createContext, useContext, useState, type ReactNode } from 'react'
import type { LocalText, Occupancy } from './api/types'

export type Lang = 'en' | 'hi'

/** Every visible text, in English and in Hindi (Devanagari). Never Hinglish. */
const strings = {
  brand_sub: ['RWA admin', 'RWA एडमिन'],
  // login
  hero: ['Run your colony from one place', 'अपनी कॉलोनी एक ही जगह से चलाएँ'],
  point_approve: ['Approve residents in one tap', 'एक टैप में निवासियों को मंज़ूरी दें'],
  point_notices: ['Send notices and see who read them', 'सूचना भेजें और देखें किसने पढ़ी'],
  point_collect: ['Collect maintenance online', 'मेंटेनेंस ऑनलाइन लें'],
  made_for: ['Made for Indian RWAs', 'भारतीय RWA के लिए बना'],
  admin_login: ['Admin login', 'एडमिन लॉगिन'],
  login_sub: ['Use the phone number registered with your RWA.', 'वही फ़ोन नंबर डालें जो आपकी RWA में दर्ज है।'],
  mobile: ['Mobile number', 'मोबाइल नंबर'],
  send_otp: ['Send OTP', 'OTP भेजें'],
  enter_otp: ['Enter the 6-digit code', '6 अंकों का कोड डालें'],
  otp_sent_to: ['Sent by SMS to', 'SMS से भेजा गया'],
  verify: ['Verify and log in', 'जाँचें और लॉगिन करें'],
  change_number: ['Change number', 'नंबर बदलें'],
  resend: ['Resend code', 'कोड फिर भेजें'],
  resend_in: ['Resend in', 'फिर भेजें'],
  seconds: ['s', 'से.'],
  resident_hint: ['Are you a resident? Use the Padosi app instead.', 'क्या आप निवासी हैं? पड़ोसी ऐप इस्तेमाल करें।'],
  trouble: ['Trouble logging in? Contact Padosi support', 'लॉगिन में दिक्कत? पड़ोसी सपोर्ट से संपर्क करें'],
  // not an admin
  not_admin_title: ['You are not an RWA admin yet', 'आप अभी RWA एडमिन नहीं हैं'],
  not_admin_body: [
    'This number is not an admin of any colony on Padosi. Ask your RWA, or claim admin access (coming soon).',
    'यह नंबर पड़ोसी पर किसी कॉलोनी का एडमिन नहीं है। अपनी RWA से पूछें, या एडमिन बनने का अनुरोध करें (जल्द आ रहा है)।',
  ],
  log_out: ['Log out', 'लॉग आउट'],
  // shell
  nav_dashboard: ['Dashboard', 'डैशबोर्ड'],
  nav_approvals: ['Approvals', 'मंज़ूरी'],
  nav_members: ['Members', 'सदस्य'],
  nav_notices: ['Notices', 'सूचनाएँ'],
  nav_status: ['Status updates', 'स्थिति अपडेट'],
  nav_billing: ['Billing', 'बिलिंग'],
  nav_complaints: ['Complaints', 'शिकायतें'],
  nav_alerts: ['Alerts', 'अलर्ट'],
  nav_settings: ['Settings', 'सेटिंग्स'],
  menu: ['Menu', 'मेन्यू'],
  search_all: ['Search members, flats…', 'सदस्य, फ़्लैट खोजें…'],
  families: ['families', 'परिवार'],
  people: ['people', 'लोग'],
  // dashboard
  good_morning: ['Good morning', 'सुप्रभात'],
  good_afternoon: ['Good afternoon', 'नमस्ते'],
  good_evening: ['Good evening', 'शुभ संध्या'],
  today_sub: ['Here’s what needs you today', 'आज आपके लिए ये काम हैं'],
  pending_approvals: ['Pending approvals', 'बाकी मंज़ूरी'],
  waiting_long: ['waiting over 2 days', '2 दिन से ज़्यादा से इंतज़ार में'],
  review: ['Review →', 'देखें →'],
  members_card: ['Members', 'सदस्य'],
  owners: ['Owners', 'मालिक'],
  tenants: ['Tenants', 'किरायेदार'],
  needs_attention: ['Needs your attention', 'आपका ध्यान चाहिए'],
  view_all: ['View all', 'सब देखें'],
  all_clear: ['Nobody is waiting. All caught up!', 'कोई इंतज़ार में नहीं है। सब हो गया!'],
  // approvals
  residents_waiting: [
    'residents waiting · approve only people you can verify',
    'निवासी इंतज़ार में · सिर्फ़ उन्हें मंज़ूरी दें जिन्हें आप पहचानते हैं',
  ],
  selected: ['selected', 'चुने गए'],
  clear: ['Clear', 'हटाएँ'],
  approve: ['Approve', 'मंज़ूर करें'],
  reject: ['Reject', 'अस्वीकार करें'],
  reject_with_reason: ['Reject with reason', 'कारण के साथ अस्वीकार करें'],
  col_resident: ['Resident', 'निवासी'],
  col_flat: ['Flat', 'फ़्लैट'],
  col_type: ['Type', 'प्रकार'],
  col_proof: ['Proof', 'प्रमाण'],
  col_actions: ['Actions', 'कार्य'],
  col_name: ['Name', 'नाम'],
  col_phone: ['Phone', 'फ़ोन'],
  col_joined: ['Joined', 'जुड़े'],
  col_status: ['Status', 'स्थिति'],
  asked_neighbours: ['Asked neighbours', 'पड़ोसियों से पूछा'],
  asked_rwa: ['Asked RWA', 'RWA से पूछा'],
  not_chosen: ['Not chosen yet', 'अभी नहीं चुना'],
  confirmed_by: ['confirmed', 'ने पुष्टि की'],
  details: ['Details', 'विवरण'],
  check_phone: ['Phone number checked by OTP', 'फ़ोन नंबर OTP से जाँचा गया'],
  check_flat: ['Flat is on the colony list', 'फ़्लैट कॉलोनी की सूची में है'],
  check_vouch: ['neighbours confirmed', 'पड़ोसियों ने पुष्टि की'],
  pick_row: ['Pick a resident to see details.', 'विवरण देखने के लिए किसी निवासी को चुनें।'],
  no_document: [
    'Document upload is not live yet. Approve only if you know this family lives here.',
    'दस्तावेज़ अपलोड अभी शुरू नहीं हुआ है। तभी मंज़ूरी दें जब आप जानते हों कि यह परिवार यहाँ रहता है।',
  ],
  empty_approvals_title: ['No one is waiting', 'कोई इंतज़ार में नहीं है'],
  empty_approvals_body: [
    'New join requests from residents will show up here.',
    'निवासियों के नए अनुरोध यहाँ दिखेंगे।',
  ],
  reject_title: ['Reject this request?', 'यह अनुरोध अस्वीकार करें?'],
  reject_help: ['The resident will see this reason.', 'निवासी को यह कारण दिखेगा।'],
  reject_placeholder: ['For example: No such resident in this flat', 'उदाहरण: इस फ़्लैट में ऐसा कोई नहीं रहता'],
  cancel: ['Cancel', 'रद्द करें'],
  approved_n: ['Approved', 'मंज़ूर किए'],
  rejected_n: ['Rejected', 'अस्वीकार किए'],
  already_decided: ['Already decided by someone else', 'किसी और ने पहले ही फ़ैसला कर दिया'],
  load_more: ['Load more', 'और दिखाएँ'],
  // members
  search_members: ['Search by name, flat or phone', 'नाम, फ़्लैट या फ़ोन से खोजें'],
  all: ['All', 'सभी'],
  export_csv: ['Export CSV', 'CSV डाउनलोड करें'],
  active: ['Active', 'सक्रिय'],
  verified: ['Verified', 'सत्यापित'],
  pending: ['Pending', 'बाकी'],
  no_members: ['No members match', 'कोई सदस्य नहीं मिला'],
  joined_on: ['Joined', 'जुड़े'],
  verified_by: ['verified by', 'सत्यापित किया'],
  by_neighbours: ['verified by 2 neighbours', '2 पड़ोसियों ने सत्यापित किया'],
  by_padosi: ['verified by the Padosi team', 'पड़ोसी टीम ने सत्यापित किया'],
  family_vehicles_later: ['Family and vehicles will show here soon.', 'परिवार और वाहन जल्द यहाँ दिखेंगे।'],
  close: ['Close', 'बंद करें'],
  // misc
  coming_soon: ['Coming soon', 'जल्द आ रहा है'],
  coming_soon_body: [
    'This part of the dashboard is being built. Approvals and Members work today.',
    'डैशबोर्ड का यह हिस्सा अभी बन रहा है। मंज़ूरी और सदस्य आज काम करते हैं।',
  ],
  go_dashboard: ['Go to dashboard', 'डैशबोर्ड पर जाएँ'],
  retry: ['Try again', 'फिर कोशिश करें'],
  loading: ['Loading…', 'लोड हो रहा है…'],
  you: ['You', 'आप'],
} satisfies Record<string, [string, string]>

export type Key = keyof typeof strings

/** Messages for backend error codes (Swagger "Errors"). */
const errors: Record<string, [string, string]> = {
  VALIDATION_FAILED: ['Please check what you entered.', 'कृपया डाली गई जानकारी जाँचें।'],
  OTP_INVALID: ['The code is wrong.', 'कोड गलत है।'],
  OTP_EXPIRED: ['The code has expired. Ask for a new one.', 'कोड की समय सीमा खत्म हो गई। नया कोड मँगाएँ।'],
  RATE_LIMITED: ['Too many tries. Please wait a little.', 'बहुत ज़्यादा कोशिशें। थोड़ा रुकें।'],
  ROLE_FORBIDDEN: ['Only RWA admins of this colony can do this.', 'यह सिर्फ़ इस कॉलोनी के RWA एडमिन कर सकते हैं।'],
  NOT_FOUND: ['Not found.', 'नहीं मिला।'],
  NETWORK: ['No internet, or the server is not answering.', 'इंटरनेट नहीं है, या सर्वर जवाब नहीं दे रहा।'],
  UPSTREAM_UNAVAILABLE: ['SMS could not be sent. Try again.', 'SMS नहीं भेजा जा सका। फिर कोशिश करें।'],
}

type I18n = {
  lang: Lang
  setLang: (l: Lang) => void
  t: (k: Key) => string
  err: (code: string) => string
  local: (x: LocalText | null | undefined) => string
  locale: string
}

const Ctx = createContext<I18n>(null!)
export const useI18n = () => useContext(Ctx)

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() =>
    localStorage.getItem('padosi.rwa.lang') === 'hi' ? 'hi' : 'en',
  )
  const i = lang === 'hi' ? 1 : 0
  const value: I18n = {
    lang,
    setLang(l) {
      localStorage.setItem('padosi.rwa.lang', l)
      document.documentElement.lang = l
      setLangState(l)
    },
    t: (k) => strings[k][i],
    err: (code) => (errors[code] ?? ['Something went wrong. Try again.', 'कुछ गलत हो गया। फिर कोशिश करें।'])[i],
    local: (x) => (x ? (lang === 'hi' && x.hi) || x.en : ''),
    locale: lang === 'hi' ? 'hi-IN' : 'en-IN',
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function roleLabel(role: Occupancy, lang: Lang) {
  const labels: Record<Occupancy, [string, string]> = {
    owner: ['Owner', 'मालिक'],
    tenant: ['Tenant', 'किरायेदार'],
    family: ['Family', 'परिवार'],
  }
  return labels[role][lang === 'hi' ? 1 : 0]
}

export function adminRoleLabel(role: string | undefined, lang: Lang) {
  const labels: Record<string, [string, string]> = {
    secretary: ['Secretary', 'सचिव'],
    president: ['President', 'अध्यक्ष'],
    treasurer: ['Treasurer', 'कोषाध्यक्ष'],
  }
  if (!role) return ''
  return (labels[role] ?? [role, role])[lang === 'hi' ? 1 : 0]
}

/** "Requested 2 days ago", "Requested yesterday". */
export function requestedAgo(iso: string, lang: Lang) {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
  const ago = new Intl.RelativeTimeFormat(lang === 'hi' ? 'hi-IN' : 'en-IN', { numeric: 'auto' }).format(
    -days,
    'day',
  )
  return lang === 'hi' ? `अनुरोध ${ago}` : `Requested ${ago}`
}

export function shortDate(iso: string | null, locale: string, withYear = false) {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
  })
}

export function initials(name: string | null) {
  if (!name) return '?'
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('')
}
