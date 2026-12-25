/**
 * Every notification the system sends, in English and Hindi (Devanagari). The text is chosen by the
 * user's language when the notification is created, and stored, so the inbox shows the same words.
 * Keep push text short and free of personal data: no names, phone numbers or flat numbers.
 */

/** What a notification is about. Stored on every row; the app can pick an icon from it. */
export const CATEGORIES = [
  'safety',
  'account',
  'verification',
  'rwa',
  'notices',
  'complaints',
  'feed',
  'status',
] as const;
export type Category = (typeof CATEGORIES)[number];

/**
 * The switches under "Notify me about" in Settings (Figma RES-24), in screen order, with their default.
 * Safety is shown on and disabled. Categories without a switch (account, verification, rwa) are always on.
 * Status has no switch either: people choose kinds to follow on the status screen.
 */
export const SWITCHES = { notices: true, complaints: true, feed: false, safety: true } as const;
export type SwitchKey = keyof typeof SWITCHES;
export const USER_SWITCHES = ['notices', 'complaints', 'feed'] as const;
export type UserSwitch = (typeof USER_SWITCHES)[number];
export const LOCKED_SWITCHES: SwitchKey[] = ['safety'];

/** Also ignore quiet hours and the daily cap. */
export const URGENT_CATEGORIES: readonly Category[] = ['safety', 'account'];

import { spokenTime } from '@/modules/essentials/rules.js';

type Params = Record<string, string | number>;

/** Complaint categories in push text. */
const COMPLAINT_TEXT: Record<string, { en: string; hi: string }> = {
  water: { en: 'water', hi: 'पानी' },
  lift: { en: 'lift', hi: 'लिफ़्ट' },
  electricity: { en: 'electricity', hi: 'बिजली' },
  garbage: { en: 'garbage', hi: 'कूड़े' },
  parking: { en: 'parking', hi: 'पार्किंग' },
  security: { en: 'security', hi: 'सुरक्षा' },
  other: { en: 'new', hi: 'नई' },
};

/** Colony Status kinds in push text. */
const KIND_TEXT: Record<string, { en: string; hi: string; backEn: string; backHi: string }> = {
  power: { en: 'Power', hi: 'बिजली', backEn: 'Power is back', backHi: 'बिजली वापस आ गई' },
  water: { en: 'Water', hi: 'पानी', backEn: 'Water is back', backHi: 'पानी वापस आ गया' },
  gas: { en: 'Gas', hi: 'गैस', backEn: 'Gas is back', backHi: 'गैस वापस आ गई' },
  internet: { en: 'Internet', hi: 'इंटरनेट', backEn: 'Internet is back', backHi: 'इंटरनेट फिर से चालू है' },
  lift: { en: 'Lift', hi: 'लिफ़्ट', backEn: 'Lift is working again', backHi: 'लिफ़्ट फिर से चालू है' },
  other: { en: 'Service', hi: 'सेवा', backEn: 'Service is back', backHi: 'सेवा फिर से चालू है' },
};
const kindText = (k: unknown) => KIND_TEXT[String(k)] ?? KIND_TEXT.other!;
interface Text {
  title: string;
  body: string;
}
interface Template {
  category: Category;
  /** High priority, `sos` Android channel. Only for safety. */
  urgent?: boolean;
  /** Also pushed in quiet hours and past the daily cap, but still muted by the user's switch. */
  ignoreQuiet?: boolean;
  deeplink?: (p: Params) => string;
  en: (p: Params) => Text;
  hi: (p: Params) => Text;
}

export const TEMPLATES = {
  'account.new_login': {
    category: 'account',
    deeplink: () => 'padosi://settings/devices',
    en: () => ({
      title: 'New login on your account',
      body: 'Your Padosi account was opened on a new phone. Not you? Sign that phone out in Settings.',
    }),
    hi: () => ({
      title: 'आपके खाते में नया लॉगिन',
      body: 'आपका पड़ोसी खाता एक नए फ़ोन पर खोला गया। यह आप नहीं थे? सेटिंग्स में जाकर उस फ़ोन को लॉग आउट करें।',
    }),
  },
  'account.login_reuse': {
    category: 'account',
    deeplink: () => 'padosi://settings/devices',
    en: () => ({
      title: 'A phone was signed out for safety',
      body: 'An old login of your account was used again, so we signed that phone out. If it was you, log in again.',
    }),
    hi: () => ({
      title: 'सुरक्षा के लिए एक फ़ोन लॉग आउट किया गया',
      body: 'आपके खाते का एक पुराना लॉगिन फिर से इस्तेमाल हुआ, इसलिए वह फ़ोन लॉग आउट कर दिया गया। अगर वह आप थे, तो फिर से लॉग इन करें।',
    }),
  },
  'verification.vouch_requested': {
    category: 'verification',
    deeplink: (p) => `padosi://verification/vouch/${p.membership_id}`,
    en: () => ({
      title: 'A neighbour needs your help',
      body: 'A new neighbour asked you to confirm they live in your colony.',
    }),
    hi: () => ({
      title: 'एक पड़ोसी को आपकी मदद चाहिए',
      body: 'एक नए पड़ोसी ने आपसे पुष्टि माँगी है कि वे आपकी कॉलोनी में रहते हैं।',
    }),
  },
  'verification.vouched': {
    category: 'verification',
    deeplink: () => 'padosi://verification',
    en: (p) => ({
      title: 'A neighbour confirmed you',
      body: `${p.count} of ${p.needed} neighbours have confirmed you.`,
    }),
    hi: (p) => ({
      title: 'एक पड़ोसी ने आपकी पुष्टि की',
      body: `${p.needed} में से ${p.count} पड़ोसियों ने आपकी पुष्टि कर दी है।`,
    }),
  },
  'verification.verified': {
    category: 'verification',
    deeplink: () => 'padosi://home',
    en: () => ({ title: 'You are verified!', body: 'Welcome to your colony on Padosi.' }),
    hi: () => ({ title: 'आप वेरिफ़ाई हो गए!', body: 'पड़ोसी पर अपनी कॉलोनी में आपका स्वागत है।' }),
  },
  'verification.rejected': {
    category: 'verification',
    deeplink: () => 'padosi://verification',
    en: () => ({
      title: 'Your join request was not approved',
      body: 'Open the app to see why and what you can do next.',
    }),
    hi: () => ({
      title: 'आपका जुड़ने का अनुरोध मंज़ूर नहीं हुआ',
      body: 'कारण और आगे क्या करें, यह देखने के लिए ऐप खोलें।',
    }),
  },
  'verification.document_rejected': {
    category: 'verification',
    deeplink: () => 'padosi://verification',
    en: () => ({
      title: 'Please send another document',
      body: 'The document you sent could not be accepted. Open the app to see why.',
    }),
    hi: () => ({
      title: 'कृपया दूसरा दस्तावेज़ भेजें',
      body: 'आपका भेजा दस्तावेज़ स्वीकार नहीं हो सका। कारण देखने के लिए ऐप खोलें।',
    }),
  },
  // A family member opened the link and joined the flat (RES-13, BE-09). Goes to whoever sent it.
  'household.joined': {
    category: 'verification',
    deeplink: () => 'padosi://household',
    en: () => ({ title: 'Family member added', body: 'Someone you invited joined your home on Padosi.' }),
    hi: () => ({
      title: 'परिवार का सदस्य जुड़ गया',
      body: 'आपके बुलाए हुए एक सदस्य Padosi पर आपके घर से जुड़ गए।',
    }),
  },
  'rwa.join_requested': {
    category: 'rwa',
    en: () => ({
      title: 'New join request',
      body: 'A new resident wants to join your colony. Review it in Approvals.',
    }),
    hi: () => ({
      title: 'जुड़ने का नया अनुरोध',
      body: 'एक नए निवासी आपकी कॉलोनी से जुड़ना चाहते हैं। अनुमोदन में देखें।',
    }),
  },
  // RWA admin claim decided by the Padosi team (BR-05). The reason is in RWA web, not in the push.
  'rwa.claim_approved': {
    category: 'rwa',
    en: () => ({
      title: 'You are now an RWA admin',
      body: 'The Padosi team approved your claim. Open Padosi RWA to approve residents and send notices.',
    }),
    hi: () => ({
      title: 'अब आप RWA एडमिन हैं',
      body: 'पड़ोसी टीम ने आपका अनुरोध मंज़ूर कर दिया। निवासियों को मंज़ूरी देने और सूचना भेजने के लिए पड़ोसी RWA खोलें।',
    }),
  },
  // BR-06: an RWA admin removed this resident. The reason stays with the RWA, not in the push.
  'membership.removed': {
    category: 'account',
    en: () => ({
      title: 'You were removed from your colony',
      body: 'An RWA admin ended your home in the colony. If this is a mistake, talk to your RWA.',
    }),
    hi: () => ({
      title: 'आपको कॉलोनी से हटा दिया गया',
      body: 'एक RWA एडमिन ने कॉलोनी में आपका घर हटा दिया है। अगर यह गलती है, तो अपने RWA से बात करें।',
    }),
  },
  // BE-09: the last owner or tenant of the flat left, so the family members' homes ended too.
  'membership.household_ended': {
    category: 'account',
    en: () => ({
      title: 'Your home in the colony has ended',
      body: 'The owner or tenant of your flat left Padosi. To stay, join again with your address.',
    }),
    hi: () => ({
      title: 'कॉलोनी में आपका घर हटा दिया गया',
      body: 'आपके फ़्लैट के मालिक या किरायेदार ने Padosi छोड़ दिया है। जुड़े रहने के लिए अपने पते से फिर जुड़ें।',
    }),
  },
  'rwa.claim_rejected': {
    category: 'rwa',
    en: () => ({
      title: 'Your RWA admin claim was not approved',
      body: 'Open Padosi RWA to see why. You can claim again with the right proof.',
    }),
    hi: () => ({
      title: 'आपका RWA एडमिन अनुरोध मंज़ूर नहीं हुआ',
      body: 'वजह जानने के लिए पड़ोसी RWA खोलें। सही प्रमाण के साथ फिर से अनुरोध कर सकते हैं।',
    }),
  },
  // Committee changed in Colony settings (RWA-14, BE-41). No names: the app shows the roles.
  'rwa.committee_added': {
    category: 'rwa',
    en: () => ({
      title: 'You are now on the RWA committee',
      body: 'An RWA admin added you. Open Padosi RWA to approve residents and send notices.',
    }),
    hi: () => ({
      title: 'अब आप RWA समिति में हैं',
      body: 'एक RWA एडमिन ने आपको जोड़ा है। निवासियों को मंज़ूरी देने और सूचना भेजने के लिए पड़ोसी RWA खोलें।',
    }),
  },
  'rwa.committee_removed': {
    category: 'rwa',
    en: () => ({
      title: 'You are no longer on the RWA committee',
      body: 'An RWA admin changed the committee. You can still use Padosi as a resident.',
    }),
    hi: () => ({
      title: 'अब आप RWA समिति में नहीं हैं',
      body: 'एक RWA एडमिन ने समिति बदली है। आप निवासी के रूप में पड़ोसी इस्तेमाल करते रहेंगे।',
    }),
  },
  'rwa.document_submitted': {
    category: 'rwa',
    en: () => ({
      title: 'New document to review',
      body: 'A resident sent a document to get verified. Review it in Approvals.',
    }),
    hi: () => ({
      title: 'जाँच के लिए नया दस्तावेज़',
      body: 'एक निवासी ने वेरिफ़िकेशन के लिए दस्तावेज़ भेजा है। अनुमोदन में देखें।',
    }),
  },
  // Notices: the title is the RWA's own words, shown as written. The body says who sent it.
  // Complaints (F19). Push text has the number and category only: no names or flats.
  'complaint.new': {
    category: 'complaints',
    deeplink: (p) => `padosi://tickets/${p.ticket_id}`,
    en: (p) => ({
      title: `New complaint #${p.number}`,
      body: `A resident raised a ${COMPLAINT_TEXT[String(p.category)]?.en ?? 'new'} complaint. Open it in Complaints.`,
    }),
    hi: (p) => ({
      title: `नई शिकायत #${p.number}`,
      body: `एक निवासी ने ${COMPLAINT_TEXT[String(p.category)]?.hi ?? 'नई'} की शिकायत की है। शिकायतें में देखें।`,
    }),
  },
  'complaint.updated': {
    category: 'complaints',
    deeplink: (p) => `padosi://tickets/${p.ticket_id}`,
    en: (p) => ({
      title: `Update on complaint #${p.number}`,
      body: 'The RWA updated this complaint. Tap to see what changed.',
    }),
    hi: (p) => ({
      title: `शिकायत #${p.number} पर अपडेट`,
      body: 'RWA ने इस शिकायत पर अपडेट दिया है। देखने के लिए टैप करें।',
    }),
  },
  'complaint.resolved': {
    category: 'complaints',
    deeplink: (p) => `padosi://tickets/${p.ticket_id}`,
    en: (p) => ({
      title: `Complaint #${p.number} marked fixed`,
      body: 'Is it fixed for you? Confirm it, or tell the RWA it is still a problem.',
    }),
    hi: (p) => ({
      title: `शिकायत #${p.number} ठीक बताई गई`,
      body: 'क्या आपके लिए ठीक हो गया? पुष्टि करें, या RWA को बताएँ कि दिक्कत अभी भी है।',
    }),
  },
  'complaint.reopened': {
    category: 'complaints',
    deeplink: (p) => `padosi://tickets/${p.ticket_id}`,
    en: (p) => ({
      title: `Complaint #${p.number} reopened`,
      body: 'The resident says it is still a problem.',
    }),
    hi: (p) => ({
      title: `शिकायत #${p.number} फिर से खुली`,
      body: 'निवासी का कहना है कि दिक्कत अभी भी है।',
    }),
  },
  'complaint.escalated': {
    category: 'complaints',
    deeplink: (p) => `padosi://tickets/${p.ticket_id}`,
    en: (p) => ({
      title: `Complaint #${p.number} is overdue`,
      body: 'Its time limit has passed. Open Complaints to follow up.',
    }),
    hi: (p) => ({
      title: `शिकायत #${p.number} की समय सीमा निकल गई`,
      body: 'इसकी समय सीमा पार हो गई है। देखने के लिए शिकायतें खोलें।',
    }),
  },
  // CON-14 "Also send to RWA admins": the banner text itself, so they can answer residents.
  'banner.rwa': {
    category: 'rwa',
    en: (p) => ({ title: 'Padosi service update', body: String(p.text_en) }),
    hi: (p) => ({ title: 'पड़ोसी सेवा अपडेट', body: `सूचना: ${String(p.text_hi || p.text_en)}` }),
  },
  'notice.published': {
    category: 'notices',
    deeplink: (p) => `padosi://notices/${p.notice_id}`,
    en: (p) => ({ title: String(p.title), body: 'New notice from your RWA. Tap to read.' }),
    hi: (p) => ({ title: String(p.title), body: 'आपकी RWA की नई सूचना। पढ़ने के लिए टैप करें।' }),
  },
  'notice.urgent': {
    category: 'notices',
    ignoreQuiet: true,
    deeplink: (p) => `padosi://notices/${p.notice_id}`,
    en: (p) => ({ title: `Urgent: ${p.title}`, body: 'Urgent notice from your RWA. Tap to read.' }),
    hi: (p) => ({ title: `ज़रूरी: ${p.title}`, body: 'आपकी RWA की ज़रूरी सूचना। पढ़ने के लिए टैप करें।' }),
  },
  // BE-35: "Remind on the app", sent by the RWA to homes that have not read a notice.
  'notice.reminder': {
    category: 'notices',
    deeplink: (p) => `padosi://notices/${p.notice_id}`,
    en: (p) => ({
      title: String(p.title),
      body: 'Your RWA is reminding you to read this notice. Tap to read.',
    }),
    hi: (p) => ({ title: String(p.title), body: 'आपकी RWA ने यह सूचना पढ़ने की याद दिलाई है। पढ़ने के लिए टैप करें।' }),
  },
  // Feed: at most one per post (or thread) in 30 minutes, naming the first person who replied.
  'feed.comment': {
    category: 'feed',
    deeplink: (p) => `padosi://posts/${p.post_id}`,
    en: (p) => ({ title: 'New reply on your post', body: `${p.name || 'A neighbour'} replied. Tap to see.` }),
    hi: (p) => ({
      title: 'आपकी पोस्ट पर नया जवाब',
      body: `${p.name || 'एक पड़ोसी'} ने जवाब दिया। देखने के लिए टैप करें।`,
    }),
  },
  'feed.reply': {
    category: 'feed',
    deeplink: (p) => `padosi://posts/${p.post_id}`,
    en: (p) => ({
      title: 'New reply to your comment',
      body: `${p.name || 'A neighbour'} replied. Tap to see.`,
    }),
    hi: (p) => ({
      title: 'आपकी टिप्पणी पर जवाब',
      body: `${p.name || 'एक पड़ोसी'} ने जवाब दिया। देखने के लिए टैप करें।`,
    }),
  },
  // Colony Status, to followers of the kind. A new problem also goes in quiet hours (FR-F25-03).
  'status.issue': {
    category: 'status',
    ignoreQuiet: true,
    deeplink: (p) => `padosi://status/${p.kind}`,
    en: (p) => ({
      title: `${kindText(p.kind).en} problem in your colony`,
      body:
        p.by_rwa === 'true'
          ? 'Reported by your RWA. Tap for updates.'
          : 'Reported by a neighbour. Tap for updates.',
    }),
    hi: (p) => ({
      title: `आपकी कॉलोनी में ${kindText(p.kind).hi} की समस्या`,
      body:
        p.by_rwa === 'true' ? 'आपकी RWA ने बताया। अपडेट के लिए टैप करें।' : 'एक पड़ोसी ने बताया। अपडेट के लिए टैप करें।',
    }),
  },
  'status.restored': {
    category: 'status',
    deeplink: (p) => `padosi://status/${p.kind}`,
    en: (p) => ({ title: kindText(p.kind).backEn, body: 'The problem in your colony is fixed. Tap to see.' }),
    hi: (p) => ({ title: kindText(p.kind).backHi, body: 'आपकी कॉलोनी में समस्या ठीक हो गई। देखने के लिए टैप करें।' }),
  },
  // Timings board: 30 minutes before, to people who turned on "Remind me". The label is the RWA's words.
  'timing.reminder': {
    category: 'status',
    deeplink: () => 'padosi://status',
    en: (p) => ({
      title: `${p.label} at ${spokenTime(String(p.time), 'en')}`,
      body: 'A reminder from your colony’s timings board.',
    }),
    hi: (p) => ({
      title: `${p.label}: ${spokenTime(String(p.time), 'hi')}`,
      body: 'आपकी कॉलोनी के टाइमिंग बोर्ड से याद दिला रहे हैं।',
    }),
  },
} satisfies Record<string, Template>;

export type NotificationType = keyof typeof TEMPLATES;

export interface Rendered extends Text {
  category: Category;
  urgent: boolean;
  ignoreQuiet: boolean;
  deeplink: string | null;
}

/** Hindi for hi-*, English for everything else. */
export function render(type: NotificationType, locale: string, params: Params = {}): Rendered {
  const t: Template = TEMPLATES[type];
  const text = locale.toLowerCase().startsWith('hi') ? t.hi(params) : t.en(params);
  return {
    ...text,
    category: t.category,
    urgent: t.urgent ?? false,
    ignoreQuiet: t.ignoreQuiet ?? false,
    deeplink: t.deeplink ? t.deeplink(params) : null,
  };
}
