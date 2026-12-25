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
  // RWA admin claim (RWA-02)
  claim_title: ['Claim admin access', 'एडमिन एक्सेस का दावा करें'],
  claim_sub: [
    'Tell us your role. Our team checks every claim by hand.',
    'अपनी भूमिका बताएं। हमारी टीम हर दावे को ख़ुद जांचती है।',
  ],
  claim_colony: ['Colony', 'कॉलोनी'],
  claim_role: ['Your role in the RWA', 'RWA में आपकी भूमिका'],
  pos_president: ['President', 'अध्यक्ष'],
  pos_secretary: ['Secretary', 'सचिव'],
  pos_treasurer: ['Treasurer', 'कोषाध्यक्ष'],
  pos_committee_member: ['Committee member', 'समिति सदस्य'],
  claim_name: ['Full name', 'पूरा नाम'],
  claim_flat: ['Your flat', 'आपका फ़्लैट'],
  claim_proof: ['Proof of your role', 'भूमिका का प्रमाण'],
  claim_upload: ['Drop a file or click to upload', 'फ़ाइल यहां छोड़ें या अपलोड करें'],
  claim_upload_sub: [
    'RWA letterhead, appointment letter or meeting minutes · PDF or JPG, up to 5 MB',
    'RWA लेटरहेड, नियुक्ति पत्र या मीटिंग के मिनट्स · PDF या JPG, 5 MB तक',
  ],
  claim_uploading: ['Uploading…', 'अपलोड हो रहा है…'],
  claim_too_many_files: ['At most 3 files.', 'ज़्यादा से ज़्यादा 3 फ़ाइलें।'],
  claim_remove_file: ['Remove {x}', '{x} हटाएं'],
  claim_phones: ['No document? Add 2 committee members', 'दस्तावेज़ नहीं है? समिति के 2 सदस्य जोड़ें'],
  claim_phones_sub: [
    'Our team will call them to confirm your role.',
    'हमारी टीम आपकी भूमिका पक्की करने के लिए उन्हें फ़ोन करेगी।',
  ],
  claim_phone_n: ['Member {x} mobile', 'सदस्य {x} का मोबाइल'],
  claim_note: ['Usually reviewed within 24 hours.', 'आमतौर पर 24 घंटे में जांच हो जाती है।'],
  claim_submit: ['Submit for review', 'जांच के लिए भेजें'],
  claim_need_name: ['Enter your full name.', 'अपना पूरा नाम लिखें।'],
  claim_need_role: ['Choose your role in the RWA.', 'RWA में अपनी भूमिका चुनें।'],
  claim_need_proof: [
    'Upload a document, or add the numbers of 2 committee members.',
    'कोई दस्तावेज़ अपलोड करें, या समिति के 2 सदस्यों के नंबर जोड़ें।',
  ],
  claim_bad_phone: ['Enter a 10-digit mobile number.', '10 अंकों का मोबाइल नंबर लिखें।'],
  claim_already_open: [
    'Your claim for this colony is already with the Padosi team.',
    'इस कॉलोनी के लिए आपका दावा पहले से पड़ोसी टीम के पास है।',
  ],
  claim_no_home_title: ['Join your colony first', 'पहले अपनी कॉलोनी से जुड़ें'],
  claim_no_home_body: [
    'Open the Padosi app, join your colony and add your flat. Then come back here to claim admin access.',
    'पड़ोसी ऐप खोलें, अपनी कॉलोनी से जुड़ें और अपना फ़्लैट जोड़ें। फिर एडमिन एक्सेस का दावा करने यहां लौटें।',
  ],
  claim_check_again: ['I have joined, check again', 'मैं जुड़ गया, फिर जांचें'],
  // claim pending / rejected
  claim_pending_title: ["We're checking your claim", 'हम आपका दावा जांच रहे हैं'],
  claim_pending_sub: [
    'Usually under 24 hours. We will send you a notification when it is done.',
    'आमतौर पर 24 घंटे से कम। पूरा होने पर हम आपको सूचना भेजेंगे।',
  ],
  claim_step_sent: ['Claim submitted', 'दावा भेजा गया'],
  claim_step_review: ['Padosi team review', 'पड़ोसी टीम जांच'],
  claim_step_review_now: ['In progress', 'जारी है'],
  claim_step_access: ['Admin access', 'एडमिन एक्सेस'],
  claim_step_access_next: ['After approval', 'मंज़ूरी के बाद'],
  claim_rejected_title: ['Your claim was not approved', 'आपका दावा मंज़ूर नहीं हुआ'],
  claim_rejected_sub: [
    'Fix what our team asked for and claim again.',
    'हमारी टीम ने जो कहा है उसे ठीक करें और फिर से दावा करें।',
  ],
  claim_reason: ['Reason from the Padosi team', 'पड़ोसी टीम का कारण'],
  claim_again: ['Claim again', 'फिर से दावा करें'],
  log_out: ['Log out', 'लॉग आउट'],
  // shell
  nav_dashboard: ['Dashboard', 'डैशबोर्ड'],
  nav_approvals: ['Approvals', 'मंज़ूरी'],
  nav_members: ['Members', 'सदस्य'],
  nav_notices: ['Notices', 'सूचनाएँ'],
  nav_status: ['Status updates', 'स्टेटस अपडेट'],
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
    'No document sent. Approve only if you know this family lives here.',
    'कोई दस्तावेज़ नहीं भेजा गया। तभी मंज़ूरी दें जब आप जानते हों कि यह परिवार यहाँ रहता है।',
  ],
  // documents (Figma RES-08 names)
  doc_electricity_bill: ['Electricity bill', 'बिजली बिल'],
  doc_rent_agreement: ['Rent agreement', 'किराया अनुबंध'],
  doc_id_with_address: ['ID with address', 'पते वाली ID'],
  waiting_document: ['Waiting for a new document', 'नए दस्तावेज़ का इंतज़ार'],
  popup_blocked: ['Allow pop-ups to open the document', 'दस्तावेज़ खोलने के लिए पॉप-अप की अनुमति दें'],
  proof: ['Proof', 'प्रमाण'],
  view_document: ['View document', 'दस्तावेज़ देखें'],
  open_new_tab: ['Open in a new tab', 'नए टैब में खोलें'],
  doc_link_note: [
    'This link works for 5 minutes and every view is recorded.',
    'यह लिंक 5 मिनट चलता है और हर बार देखना दर्ज होता है।',
  ],
  check_name: ['Name matches the document', 'नाम दस्तावेज़ से मिलता है'],
  check_address: ['Address matches the flat', 'पता फ़्लैट से मिलता है'],
  check_recent: ['Bill is newer than 3 months', 'बिल 3 महीने से नया है'],
  approve_document: ['Approve document', 'दस्तावेज़ मंज़ूर करें'],
  ask_another: ['Ask for another document', 'दूसरा दस्तावेज़ मांगें'],
  ask_another_help: [
    'The resident stays waiting and sees this reason, so they can send another document.',
    'निवासी इंतज़ार में रहेगा और उसे यह कारण दिखेगा, ताकि वह दूसरा दस्तावेज़ भेज सके।',
  ],
  ask_another_placeholder: ['For example: Bill is older than 3 months', 'उदाहरण: बिल 3 महीने से पुराना है'],
  send: ['Send', 'भेजें'],
  document_approved: ['Document approved. The resident is verified.', 'दस्तावेज़ मंज़ूर। निवासी सत्यापित हो गया।'],
  document_rejected: ['Asked for another document.', 'दूसरा दस्तावेज़ मांगा गया।'],
  reject_resident: ['Reject resident', 'निवासी अस्वीकार करें'],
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
  by_document: ['verified by a document', 'दस्तावेज़ से सत्यापित'],
  family_vehicles_later: ['Family and vehicles will show here soon.', 'परिवार और वाहन जल्द यहाँ दिखेंगे।'],
  close: ['Close', 'बंद करें'],
  // Padosi team console (Figma CON-05). {x} parts are filled in by fill().
  ops_brand: ['Padosi', 'पड़ोसी'],
  ops_brand_sub: ['Padosi team', 'पड़ोसी टीम'],
  ops_nav_pilot: ['Pilot dashboard', 'पायलट डैशबोर्ड'],
  ops_nav_colonies: ['Colonies', 'कॉलोनियां'],
  ops_nav_verification: ['Verification', 'सत्यापन'],
  ops_nav_kyc: ['Worker KYC', 'वर्कर KYC'],
  ops_nav_moderation: ['Moderation', 'मॉडरेशन'],
  ops_nav_alerts: ['Alert approval', 'अलर्ट मंज़ूरी'],
  ops_nav_users: ['Users', 'यूज़र'],
  ops_nav_support: ['Support', 'सपोर्ट'],
  ops_nav_plans: ['Plans & bank', 'प्लान और बैंक'],
  ops_nav_system: ['System', 'सिस्टम'],
  ops_env_production: ['Production', 'प्रोडक्शन'],
  ops_env_dev: ['Development', 'डेवलपमेंट'],
  ops_all_colonies: ['All colonies', 'सभी कॉलोनियां'],
  ops_search: ['Search phone, user ID, colony…', 'फ़ोन, यूज़र ID, कॉलोनी खोजें…'],
  ops_title: ['Verification queue', 'सत्यापन क़तार'],
  ops_sub: [
    'Oldest first · target 24 h · documents deleted after the decision',
    'सबसे पुराना पहले · लक्ष्य 24 घंटे · फ़ैसले के बाद दस्तावेज़ डिलीट',
  ],
  ops_hours: ['{x} h', '{x} घंटे'],
  ops_claims_owner: ['claims Owner', 'मालिक होने का दावा'],
  ops_claims_tenant: ['claims Tenant', 'किरायेदार होने का दावा'],
  ops_claims_family: ['claims Family', 'परिवार का सदस्य होने का दावा'],
  ops_applied: ['applied {x} h ago', '{x} घंटे पहले आवेदन'],
  ops_over_sla: ['Over SLA by {x} h', 'SLA से {x} घंटे ऊपर'],
  ops_due_in: ['{x} h left', '{x} घंटे बाकी'],
  ops_checks: ['Checks', 'जांच'],
  ops_check_name: ['Name matches the document', 'नाम दस्तावेज़ से मेल खाता है'],
  ops_check_address: ['Address shows {x}', 'पता {x} दिखाता है'],
  ops_check_bill: ['Bill is newer than 3 months', 'बिल 3 महीने से नया है'],
  ops_check_agreement: ['Agreement has not ended', 'अनुबंध ख़त्म नहीं हुआ है'],
  ops_check_owner: ['No other owner on {x}', '{x} पर कोई और मालिक नहीं'],
  ops_flat_has: [
    '{x} already has {n} verified member(s) ({names}).',
    '{x} पर पहले से {n} सत्यापित सदस्य ({names})।',
  ],
  ops_same_surname: ['Same surname — likely family.', 'सरनेम एक — शायद परिवार।'],
  ops_this_flat: ['this flat', 'इस फ़्लैट'],
  ops_reason: ['Reason (needed for reject)', 'कारण (रिजेक्ट के लिए ज़रूरी)'],
  ops_choose_reason: ['Choose a reason…', 'कारण चुनें…'],
  ops_reason_other: ['Other reason…', 'दूसरा कारण…'],
  ops_reason_other_placeholder: ['Write the reason the resident will see', 'वह कारण लिखें जो निवासी को दिखेगा'],
  ops_reason_name: ['Name does not match the document', 'नाम दस्तावेज़ से मेल नहीं खाता'],
  ops_reason_address: ['Address does not match the flat', 'पता फ़्लैट से मेल नहीं खाता'],
  ops_reason_old: ['Bill is older than 3 months', 'बिल 3 महीने से पुराना है'],
  ops_reason_unclear: ['Document is not clear', 'दस्तावेज़ साफ़ नहीं दिख रहा'],
  ops_reason_not_living: ['Does not live in this flat', 'इस फ़्लैट में नहीं रहते'],
  ops_need_reason: ['Choose a reason first.', 'पहले कारण चुनें।'],
  ops_approve_next: ['Approve · next', 'मंज़ूर · अगला'],
  ops_reject: ['Reject', 'रिजेक्ट'],
  ops_keys: ['A · approve   R · reject   J · next', 'A · मंज़ूर   R · रिजेक्ट   J · अगला'],
  ops_approved: ['Approved. {x} is verified.', 'मंज़ूर। {x} सत्यापित हो गए।'],
  ops_asked: ['Asked {x} for another document.', '{x} से दूसरा दस्तावेज़ मांगा गया।'],
  ops_rejected: ['Rejected {x}.', '{x} को रिजेक्ट किया गया।'],
  ops_empty_title: ['Nothing to review', 'जांचने के लिए कुछ नहीं'],
  ops_empty_body: [
    'Documents from colonies without an RWA on Padosi show up here.',
    'जिन कॉलोनियों की RWA पड़ोसी पर नहीं है, उनके दस्तावेज़ यहाँ दिखेंगे।',
  ],
  ops_not_staff_title: ['Only for the Padosi team', 'सिर्फ़ पड़ोसी टीम के लिए'],
  ops_not_staff_body: [
    'This number is not on the Padosi team. RWA admins can use the dashboard.',
    'यह नंबर पड़ोसी टीम में नहीं है। RWA एडमिन डैशबोर्ड इस्तेमाल करें।',
  ],
  ops_nav_rwa_claims: ['RWA claims', 'RWA दावे'],
  ops_nav_legal: ['Legal pages', 'क़ानूनी पेज'],
  cfg_title: ['App config', 'ऐप सेटिंग'],
  cfg_sub: [
    'What every Padosi app gets when it starts. Changes reach phones within a minute.',
    'हर पड़ोसी ऐप शुरू होते ही यह लेता है। बदलाव एक मिनट में फ़ोन तक पहुँचते हैं।',
  ],
  cfg_last_saved: ['Last saved {x}', 'आख़िरी बार सहेजा: {x}'],
  cfg_versions: ['App versions', 'ऐप वर्ज़न'],
  cfg_versions_help: [
    'Below the minimum, the app is blocked with “Update required”. Below the recommended one, users see a banner they can close.',
    'न्यूनतम से पुराना ऐप “अपडेट ज़रूरी है” पर रुक जाता है। सुझाए गए से पुराने ऐप में एक बैनर दिखता है जिसे बंद किया जा सकता है।',
  ],
  cfg_min: ['Minimum version', 'न्यूनतम वर्ज़न'],
  cfg_min_help: ['Raise only for security fixes.', 'सिर्फ़ सुरक्षा सुधार के लिए बढ़ाएँ।'],
  cfg_recommended: ['Recommended version', 'सुझाया गया वर्ज़न'],
  cfg_recommended_help: ['The latest version in the stores.', 'स्टोर में मौजूद नया वर्ज़न।'],
  cfg_size: ['Download size (MB)', 'डाउनलोड साइज़ (MB)'],
  cfg_size_help: ['“About 20 MB” under Update now. Empty = hidden.', '“लगभग 20 MB”। ख़ाली छोड़ें तो नहीं दिखेगा।'],
  cfg_whats_new: ['What’s new in {x} (up to 5 lines)', '{x} में नया (ज़्यादा से ज़्यादा 5 लाइन)'],
  cfg_whats_new_line: ['What’s new, line', 'नया, लाइन'],
  cfg_add_line: ['Add a line', 'लाइन जोड़ें'],
  cfg_remove_line: ['Remove this line', 'यह लाइन हटाएँ'],
  cfg_banner: ['Incident banner', 'सूचना बैनर'],
  cfg_banner_help: [
    'Shown at the top of Home for everyone, for outages or maintenance.',
    'सबके होम पर सबसे ऊपर दिखता है, सेवा बंद होने या रखरखाव के समय।',
  ],
  cfg_banner_on: ['Show a banner', 'बैनर दिखाएँ'],
  cfg_severity: ['Type', 'प्रकार'],
  cfg_sev_info: ['Information (blue)', 'जानकारी (नीला)'],
  cfg_sev_warn: ['Warning (yellow)', 'चेतावनी (पीला)'],
  cfg_sev_critical: ['Critical (red)', 'गंभीर (लाल)'],
  cfg_text_en: ['Text in English', 'अंग्रेज़ी में टेक्स्ट'],
  cfg_text_hi: ['Text in Hindi', 'हिंदी में टेक्स्ट'],
  cfg_grievance: ['Grievance Officer', 'शिकायत अधिकारी'],
  cfg_grievance_help: [
    'Shown on Help & policies in the app. Needed by law before launch.',
    'ऐप में “मदद और नीतियाँ” पर दिखता है। लॉन्च से पहले क़ानूनन ज़रूरी।',
  ],
  cfg_grievance_on: ['Show the Grievance Officer', 'शिकायत अधिकारी दिखाएँ'],
  cfg_g_name: ['Name', 'नाम'],
  cfg_g_email: ['Email', 'ईमेल'],
  cfg_g_days: ['Replies within (days)', 'कितने दिन में जवाब'],
  cfg_flags: ['Feature switches', 'फ़ीचर स्विच'],
  cfg_flags_help: ['Read only here for now.', 'अभी यहाँ सिर्फ़ देख सकते हैं।'],
  cfg_bad_version: ['Write versions like 1.4.0.', 'वर्ज़न 1.4.0 जैसे लिखें।'],
  cfg_recommended_below: [
    'The recommended version cannot be below the minimum.',
    'सुझाया गया वर्ज़न न्यूनतम से कम नहीं हो सकता।',
  ],
  cfg_need_banner: ['Write the banner text in English.', 'बैनर का टेक्स्ट अंग्रेज़ी में लिखें।'],
  cfg_need_grievance: ['Add the officer’s name and email.', 'अधिकारी का नाम और ईमेल लिखें।'],
  cfg_confirm_min: [
    'Everyone below {x} will be blocked until they update. Continue?',
    '{x} से पुराने ऐप अपडेट होने तक बंद रहेंगे। आगे बढ़ें?',
  ],
  cfg_save: ['Save', 'सहेजें'],
  cfg_reset: ['Undo changes', 'बदलाव हटाएँ'],
  cfg_saved: ['Saved. Phones get it within a minute.', 'सहेज दिया। एक मिनट में फ़ोन तक पहुँचेगा।'],
  legal_title: ['Legal pages', 'क़ानूनी पेज'],
  legal_sub: [
    'Guidelines, Privacy and Terms in the app. Every publish is a new version; old ones are kept.',
    'ऐप में नियम, गोपनीयता और शर्तें। हर बार पब्लिश करने पर नया वर्ज़न बनता है, पुराने रखे जाते हैं।',
  ],
  legal_terms_version: [
    'Users accept “Terms & privacy v{x}” when they log in.',
    'लॉग इन पर यूज़र “शर्तें और गोपनीयता v{x}” स्वीकार करते हैं।',
  ],
  legal_guidelines: ['Guidelines', 'नियम'],
  legal_privacy: ['Privacy', 'गोपनीयता'],
  legal_terms: ['Terms', 'शर्तें'],
  legal_not_published: ['Not published: the app shows nothing', 'पब्लिश नहीं: ऐप में कुछ नहीं दिखता'],
  legal_published_on: ['Published {x}', 'पब्लिश: {x}'],
  legal_title_en: ['Title in English', 'अंग्रेज़ी में शीर्षक'],
  legal_title_hi: ['Title in Hindi', 'हिंदी में शीर्षक'],
  legal_format: [
    'Plain text. Blank line = new paragraph · “# ” heading · “## ” smaller heading · “- ” list item. No HTML.',
    'सादा टेक्स्ट। ख़ाली लाइन = नया पैराग्राफ़ · “# ” शीर्षक · “## ” छोटा शीर्षक · “- ” सूची। HTML नहीं।',
  ],
  legal_body_en: ['Text in English', 'अंग्रेज़ी में टेक्स्ट'],
  legal_body_hi: ['Text in Hindi', 'हिंदी में टेक्स्ट'],
  legal_body_hi_help: [
    'Empty = Hindi users see the English text.',
    'ख़ाली छोड़ें तो हिंदी वाले यूज़र अंग्रेज़ी टेक्स्ट देखेंगे।',
  ],
  legal_note: ['What changed (for the team)', 'क्या बदला (टीम के लिए)'],
  legal_note_placeholder: ['For example: added the grievance timeline', 'जैसे: शिकायत की समय-सीमा जोड़ी'],
  legal_terms_warning: [
    'Publishing this asks every user to accept the terms again. Get the lawyer’s sign-off first.',
    'इसे पब्लिश करने पर हर यूज़र से शर्तें फिर से स्वीकार करवाई जाएँगी। पहले वकील से मंज़ूरी लें।',
  ],
  legal_publish: ['Publish {x}', '{x} पब्लिश करें'],
  legal_confirm: ['Publish {x} for every user?', '{x} सभी यूज़र के लिए पब्लिश करें?'],
  legal_confirm_terms: [
    'Publish {x}? Every user will be asked to accept it again.',
    '{x} पब्लिश करें? हर यूज़र से इसे फिर से स्वीकार करवाया जाएगा।',
  ],
  legal_published: ['Published {x}.', '{x} पब्लिश हो गया।'],
  ops_claims_title: ['RWA admin claims', 'RWA एडमिन दावे'],
  ops_claims_sub: [
    'People who say they run their colony’s RWA. Call them, check the proof, then decide.',
    'जो कहते हैं कि वे अपनी कॉलोनी की RWA चलाते हैं। फ़ोन करें, प्रमाण जांचें, फिर फ़ैसला करें।',
  ],
  ops_claims_empty_title: ['No claims to review', 'जांचने के लिए कोई दावा नहीं'],
  ops_claims_empty_body: ['New RWA admin claims will show up here.', 'नए RWA एडमिन दावे यहां दिखेंगे।'],
  ops_claim_wants: ['wants to be {x}', '{x} बनना चाहते हैं'],
  ops_claim_home_pending: ['Home not verified yet', 'घर अभी सत्यापित नहीं'],
  ops_claim_home_verified: ['Home verified', 'घर सत्यापित'],
  ops_claim_call: ['Call', 'फ़ोन करें'],
  ops_claim_dispute: [
    'Dispute: {x} other open claims for this colony. Decide them together.',
    'विवाद: इस कॉलोनी के {x} और खुले दावे हैं। सबका फ़ैसला साथ करें।',
  ],
  ops_claim_change: [
    'This colony already has {x} admins. Approving adds one more — check with them.',
    'इस कॉलोनी में पहले से {x} एडमिन हैं। मंज़ूरी से एक और जुड़ेगा — उनसे पूछ लें।',
  ],
  ops_claim_proof: ['Proof', 'प्रमाण'],
  ops_claim_no_proof: [
    'No document. Call the committee members below.',
    'कोई दस्तावेज़ नहीं। नीचे दिए समिति सदस्यों को फ़ोन करें।',
  ],
  ops_claim_members: ['Committee members to call', 'फ़ोन करने के लिए समिति सदस्य'],
  ops_claim_file_n: ['Document {x}', 'दस्तावेज़ {x}'],
  ops_claim_reason: [
    'Reason (needed for reject; the claimant sees it)',
    'कारण (रिजेक्ट के लिए ज़रूरी; दावा करने वाले को दिखेगा)',
  ],
  ops_claim_reason_placeholder: [
    'For example: the committee letter is not signed. Upload the signed letter.',
    'जैसे: समिति का पत्र साइन नहीं है। साइन किया हुआ पत्र अपलोड करें।',
  ],
  ops_claim_need_reason: ['Write why, so they can fix it.', 'कारण लिखें, ताकि वे ठीक कर सकें।'],
  ops_claim_approve: ['Approve as admin', 'एडमिन के रूप में मंज़ूर करें'],
  ops_claim_approved: ['{x} is now an RWA admin.', '{x} अब RWA एडमिन हैं।'],
  ops_claim_rejected: ['Rejected the claim of {x}.', '{x} का दावा रिजेक्ट किया गया।'],
  ops_claim_conflict: [
    'Already decided, or their home in this colony is no longer open. Reject the claim.',
    'पहले ही फ़ैसला हो चुका है, या इस कॉलोनी में उनका घर अब खुला नहीं है। दावा रिजेक्ट करें।',
  ],
  ops_soon: ['Coming soon', 'जल्द आ रहा है'],
  ops_console_link: ['Padosi team console', 'पड़ोसी टीम कंसोल'],
  rwa_dashboard_link: ['RWA dashboard', 'RWA डैशबोर्ड'],
  // notifications (bell in the top bar)
  notifications: ['Notifications', 'नोटिफ़िकेशन'],
  notif_unread: ['{x} unread', '{x} बिना पढ़े'],
  mark_all_read: ['Mark all read', 'सब पढ़ा हुआ करें'],
  notif_empty_title: ['No notifications yet', 'अभी कोई नोटिफ़िकेशन नहीं'],
  notif_empty_body: [
    'Join requests and documents to review will show up here.',
    'जुड़ने के अनुरोध और जाँचने वाले दस्तावेज़ यहाँ दिखेंगे।',
  ],
  show_older: ['Show older', 'पुराने दिखाएँ'],
  just_now: ['Just now', 'अभी'],
  // notices (Figma RWA-06 composer, RWA-07 list + read report, RWA-S05 first time, RWA-S07 offline)
  notices_title: ['Notices', 'सूचनाएँ'],
  notices_sub: ['See who read what · nudge the rest', 'देखें किसने क्या पढ़ा · बाकी को याद दिलाएँ'],
  new_notice: ['New notice', 'नई सूचना'],
  col_notice: ['Notice', 'सूचना'],
  col_sent: ['Sent', 'भेजी'],
  col_priority: ['Priority', 'प्राथमिकता'],
  col_read: ['Read', 'पढ़ी'],
  draft: ['Draft', 'ड्राफ़्ट'],
  expired: ['Taken down', 'हटाई गई'],
  today: ['Today', 'आज'],
  prio_normal: ['Normal', 'सामान्य'],
  prio_important: ['Important', 'ज़रूरी'],
  prio_urgent: ['Urgent', 'अति आवश्यक'],
  read_of: ['{read} of {total} families read it', '{total} में से {read} परिवारों ने पढ़ी'],
  by_block: ['By block', 'ब्लॉक के हिसाब से'],
  no_block: ['No block', 'बिना ब्लॉक'],
  not_read_yet: ['Not read yet · {x}', 'अभी नहीं पढ़ी · {x}'],
  all_read: ['Every family has read it.', 'सभी परिवारों ने पढ़ ली है।'],
  more_unread: ['+ {x} more', '+ {x} और'],
  sms_unread: ['Send SMS to {x} who haven’t read', 'न पढ़ने वाले {x} को SMS भेजें'],
  sms_soon: ['SMS reminders are coming soon.', 'SMS रिमाइंडर जल्द आ रहे हैं।'],
  take_down: ['Take down', 'हटाएँ'],
  take_down_confirm: [
    'Residents will stop seeing this notice. The read report stays. Take it down?',
    'निवासियों को यह सूचना दिखनी बंद हो जाएगी। पढ़ने की रिपोर्ट बनी रहेगी। हटाएँ?',
  ],
  taken_down_on: ['Not shown to residents any more.', 'अब निवासियों को नहीं दिखती।'],
  draft_panel: ['Not sent yet. Nobody sees a draft.', 'अभी भेजी नहीं गई। ड्राफ़्ट किसी को नहीं दिखता।'],
  edit_draft: ['Edit draft', 'ड्राफ़्ट बदलें'],
  delete_draft: ['Delete', 'मिटाएँ'],
  delete_confirm: ['Delete this draft?', 'यह ड्राफ़्ट मिटाएँ?'],
  first_notice_sub: [
    'Every resident gets a notification · you see who read it',
    'हर निवासी को नोटिफ़िकेशन मिलता है · आप देखते हैं किसने पढ़ा',
  ],
  first_notice_title: ['Send your first notice', 'अपनी पहली सूचना भेजें'],
  first_notice_body: [
    'Water cuts, meetings, festival plans. Residents read it in English or Hindi, and you see the read %.',
    'पानी की कटौती, मीटिंग, त्योहार की योजना। निवासी अंग्रेज़ी या हिंदी में पढ़ते हैं, और आप देखते हैं कितने % ने पढ़ा।',
  ],
  write_notice: ['Write a notice', 'सूचना लिखें'],
  tpl_hint: ['Start from a template or write your own.', 'टेम्पलेट से शुरू करें या खुद लिखें।'],
  tpl_water: ['Water cut', 'पानी बंद'],
  tpl_meeting: ['Society meeting', 'सोसाइटी मीटिंग'],
  tpl_maintenance: ['Maintenance due', 'मेंटेनेंस बकाया'],
  tpl_water_title: ['Water supply off on Sunday, 10 am – 2 pm', 'रविवार को सुबह 10 से दोपहर 2 बजे तक पानी बंद'],
  tpl_water_body: [
    'Tanks will be cleaned on Sunday. Please store water on Saturday night.',
    'रविवार को टंकियों की सफ़ाई होगी। कृपया शनिवार रात पानी भरकर रख लें।',
  ],
  tpl_meeting_title: ['Society meeting this Sunday at 11 am', 'इस रविवार सुबह 11 बजे सोसाइटी मीटिंग'],
  tpl_meeting_body: [
    'All residents are invited to the community hall. Agenda: maintenance, security and parking.',
    'सभी निवासी सामुदायिक भवन में आमंत्रित हैं। विषय: मेंटेनेंस, सुरक्षा और पार्किंग।',
  ],
  tpl_maintenance_title: ['Maintenance for this month is due', 'इस महीने का मेंटेनेंस बकाया है'],
  tpl_maintenance_body: [
    'Please pay this month’s maintenance by the 10th to avoid a late fee.',
    'देर से भुगतान शुल्क से बचने के लिए कृपया 10 तारीख तक इस महीने का मेंटेनेंस जमा करें।',
  ],
  // composer
  compose_sub: [
    'Residents get it in the Padosi app with a push notification',
    'निवासियों को यह पड़ोसी ऐप में पुश नोटिफ़िकेशन के साथ मिलती है',
  ],
  edit_notice: ['Edit draft', 'ड्राफ़्ट बदलें'],
  all_notices: ['All notices', 'सभी सूचनाएँ'],
  f_title: ['Title', 'शीर्षक'],
  f_message: ['Message', 'संदेश'],
  add_file: ['Add file', 'फ़ाइल जोड़ें'],
  remove_file: ['Remove {x}', '{x} हटाएँ'],
  uploading: ['Uploading…', 'अपलोड हो रहा है…'],
  file_rules: ['PDF, JPG or PNG · up to 5 MB · 5 files', 'PDF, JPG या PNG · 5 MB तक · 5 फ़ाइलें'],
  file_too_big: ['{x} is bigger than 5 MB.', '{x} 5 MB से बड़ी है।'],
  file_type: ['{x}: only PDF, JPG or PNG.', '{x}: सिर्फ़ PDF, JPG या PNG।'],
  too_many_files: ['At most 5 files.', 'ज़्यादा से ज़्यादा 5 फ़ाइलें।'],
  f_priority: ['Priority', 'प्राथमिकता'],
  urgent_hint: [
    'Urgent notices reach phones even during quiet hours. Use only when it can’t wait.',
    'अति आवश्यक सूचना शांत समय में भी फ़ोन पर पहुँचती है। सिर्फ़ तभी चुनें जब रुका न जा सके।',
  ],
  f_who: ['Who gets it', 'किसे मिलेगी'],
  aud_all: ['All residents', 'सभी निवासी'],
  aud_blocks: ['Pick blocks', 'ब्लॉक चुनें'],
  aud_owners: ['Owners only', 'सिर्फ़ मालिक'],
  aud_tenants: ['Tenants only', 'सिर्फ़ किरायेदार'],
  pick_block_hint: ['Choose one or more blocks.', 'एक या ज़्यादा ब्लॉक चुनें।'],
  f_show_until: ['Show until', 'कब तक दिखे'],
  show_until_hint: ['Leave empty to keep it.', 'हमेशा रखने के लिए ख़ाली छोड़ें।'],
  f_reach: ['Reach', 'कितनों तक'],
  reach_families: ['{x} families', '{x} परिवार'],
  save_draft: ['Save draft', 'ड्राफ़्ट सेव करें'],
  send_notice: ['Send notice', 'सूचना भेजें'],
  preview_label: ['Preview · resident app', 'प्रीव्यू · निवासी ऐप'],
  preview_title: ['Your title shows here', 'आपका शीर्षक यहाँ दिखेगा'],
  preview_body: ['Your message shows here.', 'आपका संदेश यहाँ दिखेगा।'],
  rwa_suffix: ['RWA', 'RWA'],
  need_title: ['Write a title of at least 3 letters.', 'कम से कम 3 अक्षर का शीर्षक लिखें।'],
  need_message: ['Write the message.', 'संदेश लिखें।'],
  need_block: ['Choose at least one block.', 'कम से कम एक ब्लॉक चुनें।'],
  err_audience_empty: [
    'Nobody in this colony is in the chosen audience yet.',
    'चुने गए लोगों में इस कॉलोनी का अभी कोई नहीं है।',
  ],
  err_show_until: ['“Show until” must be later than now.', '“कब तक दिखे” अभी के बाद का समय होना चाहिए।'],
  err_already_sent: ['This notice was already sent.', 'यह सूचना पहले ही भेजी जा चुकी है।'],
  sent_toast: ['Notice sent to {x} families.', 'सूचना {x} परिवारों को भेजी गई।'],
  draft_toast: ['Draft saved.', 'ड्राफ़्ट सेव हो गया।'],
  offline_title: ['You’re offline', 'आप ऑफ़लाइन हैं'],
  offline_body: [
    'Your draft is saved on this device. Send it again when you’re back online.',
    'आपका ड्राफ़्ट इस डिवाइस पर सेव है। इंटरनेट आने पर फिर भेजें।',
  ],
  retry_now: ['Retry now', 'अभी फिर भेजें'],
  local_saved: ['Draft saved {x} · on this device', 'ड्राफ़्ट {x} सेव हुआ · इस डिवाइस पर'],
  // dashboard
  last_notice: ['Last notice', 'पिछली सूचना'],
  last_notice_read: ['{x}% read · {read} of {total} families', '{x}% ने पढ़ी · {total} में से {read} परिवार'],
  see_who_read: ['See who read', 'देखें किसने पढ़ी'],
  no_notice_yet: ['No notice sent yet.', 'अभी कोई सूचना नहीं भेजी।'],
  // status updates (RWA-08)
  status_title: ['Status updates', 'स्टेटस अपडेट'],
  status_sub: ['Tell everyone what’s working and what isn’t', 'सबको बताएं क्या चल रहा है और क्या नहीं'],
  f_kind: ['What', 'किसका'],
  f_state: ['State', 'हालत'],
  f_eta: ['Back by (ETA)', 'कब तक ठीक'],
  f_note: ['Note for residents', 'निवासियों के लिए नोट'],
  note_hint: ['Like: Transformer repair, BSES says 2 hours', 'जैसे: ट्रांसफ़ॉर्मर ठीक हो रहा है, BSES ने 2 घंटे बताए'],
  kind_power: ['Power', 'बिजली'],
  kind_water: ['Water', 'पानी'],
  kind_gas: ['Gas', 'गैस'],
  kind_internet: ['Internet', 'इंटरनेट'],
  kind_lift: ['Lift', 'लिफ़्ट'],
  kind_other: ['Other', 'अन्य'],
  state_issue: ['Disrupted', 'रुकावट'],
  state_restored: ['Fixed', 'ठीक हो गया'],
  state_ok: ['Normal', 'सामान्य'],
  status_sent_new: [
    'Sent. Residents who follow it get a notification.',
    'भेज दिया। जो निवासी इसे फ़ॉलो करते हैं, उन्हें सूचना जाएगी।',
  ],
  status_sent_merged: ['Updated the open report.', 'खुली रिपोर्ट अपडेट हो गई।'],
  status_now: ['Live now', 'अभी की स्थिति'],
  rwa_badge: ['RWA', 'RWA'],
  homes_have_it: ['{x} homes have it', '{x} घरों में है'],
  no_history: ['No reports in the last 30 days.', 'पिछले 30 दिनों में कोई रिपोर्ट नहीं।'],
  by_rwa: ['RWA', 'RWA'],
  by_resident: ['Resident', 'निवासी'],
  err_eta_past: ['Pick a time in the future.', 'आगे का कोई समय चुनें।'],
  // timings board
  timings_title: ['Daily timings board', 'रोज़ का समय'],
  timings_sub: [
    'Residents see this on Colony Status and can turn on a reminder 30 minutes before.',
    'निवासी इसे कॉलोनी स्टेटस में देखते हैं और 30 मिनट पहले का रिमाइंडर चालू कर सकते हैं।',
  ],
  timings_empty: [
    'No timings yet. Add water, garbage van or milk.',
    'अभी कोई टाइमिंग नहीं। पानी, कूड़ा गाड़ी या दूध जोड़ें।',
  ],
  tpl_water_supply: ['Water supply', 'पानी की सप्लाई'],
  tpl_garbage_van: ['Garbage van', 'कूड़ा गाड़ी'],
  tpl_milk: ['Milk', 'दूध'],
  f_label: ['Name', 'नाम'],
  f_time: ['Time', 'समय'],
  every_day: ['Every day', 'हर दिन'],
  add_timing: ['+ Add timing', '+ टाइमिंग जोड़ें'],
  remove: ['Remove', 'हटाएँ'],
  save_changes: ['Save changes', 'बदलाव सेव करें'],
  saved: ['Saved', 'सेव हो गया'],
  unsaved: ['Unsaved changes', 'बदलाव सेव नहीं हुए'],
  need_label: ['Give every row a name.', 'हर लाइन को नाम दें।'],
  day_mon: ['Mon', 'सोम'],
  day_tue: ['Tue', 'मंगल'],
  day_wed: ['Wed', 'बुध'],
  day_thu: ['Thu', 'गुरु'],
  day_fri: ['Fri', 'शुक्र'],
  day_sat: ['Sat', 'शनि'],
  day_sun: ['Sun', 'रवि'],
  // colony settings (RWA-14)
  settings_title: ['Colony settings', 'कॉलोनी सेटिंग्स'],
  settings_sub: ['What residents see about your colony', 'निवासी आपकी कॉलोनी के बारे में क्या देखते हैं'],
  colony_name: ['Colony name', 'कॉलोनी का नाम'],
  profile_hint: [
    'To change the name or blocks, write to Padosi support.',
    'नाम या ब्लॉक बदलने के लिए पड़ोसी सपोर्ट को लिखें।',
  ],
  essentials_title: ['Essential numbers', 'ज़रूरी नंबर'],
  essentials_sub: [
    'Residents see these on Home and can call with one tap, even without internet.',
    'निवासी इन्हें होम पर देखते हैं और एक टैप में कॉल कर सकते हैं, इंटरनेट के बिना भी।',
  ],
  essentials_default_hint: [
    'Every colony starts with these national numbers. Add your guard, RWA office and nearby hospital.',
    'हर कॉलोनी इन राष्ट्रीय नंबरों से शुरू होती है। अपने गार्ड, RWA ऑफ़िस और पास के अस्पताल का नंबर जोड़ें।',
  ],
  national: ['National', 'राष्ट्रीय'],
  f_category: ['Type', 'प्रकार'],
  f_phone: ['Phone', 'फ़ोन'],
  add_number: ['+ Add number', '+ नंबर जोड़ें'],
  move_up: ['Move up', 'ऊपर करें'],
  move_down: ['Move down', 'नीचे करें'],
  need_name_phone: ['Every number needs a name and a phone number.', 'हर नंबर का नाम और फ़ोन नंबर ज़रूरी है।'],
  bad_phone: ['Check the phone number: {x}', 'फ़ोन नंबर जाँचें: {x}'],
  cat_emergency: ['Emergency', 'आपातकाल'],
  cat_police: ['Police', 'पुलिस'],
  cat_medical: ['Medical', 'चिकित्सा'],
  cat_helpline: ['Helpline', 'हेल्पलाइन'],
  cat_utility: ['Utility', 'बिजली-पानी-गैस'],
  cat_rwa: ['RWA', 'RWA'],
  cat_security: ['Security', 'सुरक्षा'],
  cat_other: ['Other', 'अन्य'],
  remove_from_colony: ['Remove from colony', 'कॉलोनी से हटाएँ'],
  remove_title: ['Remove {x} from the colony?', '{x} को कॉलोनी से हटाएँ?'],
  remove_help: [
    'They lose access right away and get a notification. Their posts stay, as "Former resident". Only the RWA sees this reason.',
    'उनकी पहुँच तुरंत बंद होगी और उन्हें सूचना मिलेगी। उनकी पोस्ट "पूर्व निवासी" के नाम से रहेंगी। यह वजह सिर्फ़ RWA देखेगा।',
  ],
  remove_placeholder: ['For example: moved out last month', 'जैसे: पिछले महीने घर छोड़ दिया'],
  removed_x: ['{x} was removed from the colony.', '{x} को कॉलोनी से हटा दिया गया।'],
  committee_title: ['Committee', 'समिति'],
  committee_sub: [
    'They can approve residents, send notices and change these settings.',
    'ये निवासियों को मंज़ूरी दे सकते हैं, सूचना भेज सकते हैं और ये सेटिंग्स बदल सकते हैं।',
  ],
  committee_role: ['Role', 'पद'],
  committee_remove_confirm: [
    'Take {x} off the committee? They stay a resident.',
    '{x} को समिति से हटाएँ? वे निवासी बने रहेंगे।',
  ],
  committee_remove_me: [
    'Step down from the committee? You will not be able to open this dashboard.',
    'समिति से हटें? आप यह डैशबोर्ड नहीं खोल पाएँगे।',
  ],
  yes_remove: ['Yes, remove', 'हाँ, हटाएँ'],
  committee_search: ['Search a resident by name or flat', 'नाम या फ़्लैट से निवासी खोजें'],
  committee_no_match: ['No verified resident found.', 'कोई वेरिफ़ाइड निवासी नहीं मिला।'],
  committee_add: ['Add to committee', 'समिति में जोड़ें'],
  committee_already: ['On the committee', 'समिति में हैं'],
  committee_added: ['{x} added. They will get a notification.', '{x} जोड़े गए। उन्हें सूचना मिलेगी।'],
  committee_last_admin: [
    'The colony needs at least one RWA admin. Add someone else first.',
    'कॉलोनी में कम से कम एक RWA एडमिन ज़रूरी है। पहले किसी और को जोड़ें।',
  ],
  see_committee: ['Manage committee', 'समिति संभालें'],
  post_update_title: ['Post an update', 'अपडेट डालें'],
  post_update: ['Post update', 'अपडेट डालें'],
  post_hint: ['Residents see this on the Home screen right away.', 'निवासियों को ये तुरंत होम स्क्रीन पर दिखेगा।'],
  state_cut: ['Cut', 'कटौती'],
  state_repair: ['Under repair', 'मरम्मत जारी'],
  back_by: ['back by {x}', '{x} तक'],
  edit: ['Edit', 'बदलें'],
  save: ['Save', 'सेव करें'],
  yesterday: ['Yesterday', 'कल'],
  tab_profile: ['Profile', 'प्रोफ़ाइल'],
  tab_essentials: ['Essential numbers', 'ज़रूरी नंबर'],
  tab_committee: ['Committee', 'समिति'],
  tab_volunteers: ['Volunteers', 'वॉलंटियर'],
  tab_bank: ['Bank account', 'बैंक खाता'],
  add_short: ['+ Add', '+ जोड़ें'],
  add_member: ['+ Add member', '+ सदस्य जोड़ें'],
  area_city: ['Area', 'इलाका'],
  blocks: ['Blocks', 'ब्लॉक'],
  families_label: ['Families', 'परिवार'],
  tab_soon: ['This is coming soon.', 'यह जल्द आ रहा है।'],
  see_all_n: ['See all {x}', 'सभी {x} देखें'],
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
  INVALID_STATE_TRANSITION: ['Already decided by someone else.', 'किसी और ने पहले ही फ़ैसला कर दिया।'],
  NETWORK: ['No internet, or the server is not answering.', 'इंटरनेट नहीं है, या सर्वर जवाब नहीं दे रहा।'],
  UPSTREAM_UNAVAILABLE: ['SMS could not be sent. Try again.', 'SMS नहीं भेजा जा सका। फिर कोशिश करें।'],
  MEMBERSHIP_REQUIRED: ['Join this colony in the Padosi app first.', 'पहले पड़ोसी ऐप में इस कॉलोनी से जुड़ें।'],
  UPLOAD_FAILED: ['The file could not be uploaded. Try again.', 'फ़ाइल अपलोड नहीं हो सकी। फिर कोशिश करें।'],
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
    committee_member: ['Committee member', 'समिति सदस्य'],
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

/** "5 minutes ago", "2 hours ago", "yesterday"; under a minute is "Just now". */
export function timeAgo(iso: string, lang: Lang) {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return strings.just_now[lang === 'hi' ? 1 : 0]
  const fmt = new Intl.RelativeTimeFormat(lang === 'hi' ? 'hi-IN' : 'en-IN', { numeric: 'auto' })
  if (s < 3600) return fmt.format(-Math.floor(s / 60), 'minute')
  if (s < 86_400) return fmt.format(-Math.floor(s / 3600), 'hour')
  return fmt.format(-Math.floor(s / 86_400), 'day')
}

export function shortDate(iso: string | null, locale: string, withYear = false) {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
  })
}

/** Puts values into {x}-style gaps of a text. */
export function fill(text: string, values: Record<string, string | number>) {
  return text.replace(/\{(\w+)\}/g, (all, k: string) => (k in values ? String(values[k]) : all))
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
