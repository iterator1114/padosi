import { useSession, homeLabel, currentHome } from '../api/session'
import React, { useState } from 'react'
import { View } from 'react-native'
import {
  House,
  Phone,
  Users,
  CheckCircle2,
  Camera,
  Upload,
  FileText,
  Wrench,
  UserPlus,
  Bell,
  Mic,
  Search,
  CircleHelp,
  Car,
  Lock,
  Settings,
  Download,
  WifiOff,
  Briefcase,
  UserRoundCheck,
} from 'lucide-react-native'
import {
  Page,
  Tap,
  Txt,
  H,
  Sub,
  Card,
  Btn,
  Item,
  Stack,
  Row,
  Line,
  Field,
  Tick,
  Avatar,
  Note,
  Tile,
  Hero,
  Link,
  useApp,
  c,
  s,
  Badge,
  Seg,
  Toggle,
  Sheet,
} from '../ui'
import { screens } from '../routes'

import { Post } from './Community'
export function QR({ size = 138 }: { size?: number }) {
  // Deliberately decorative. No contact details or live URLs are encoded.
  const unit = size / 21
  return (
    <View
      accessible
      accessibilityLabel="Sample QR"
      style={{ alignSelf: 'center', backgroundColor: 'white', padding: 8, borderRadius: 10 }}
    >
      {Array.from({ length: 21 }, (_, y) => (
        <View key={y} style={{ flexDirection: 'row' }}>
          {Array.from({ length: 21 }, (_, x) => {
            const a = x > 13 ? 20 - x : x,
              b = y > 13 ? 20 - y : y
            const finder = a < 7 && b < 7 && !(x > 13 && y > 13)
            const dark = finder
              ? Math.max(Math.abs(a - 3), Math.abs(b - 3)) !== 2
              : (x * y * 17 + y * 31 + x * 13) % 23 < 10
            return (
              <View key={x} style={{ width: unit, height: unit, backgroundColor: dark ? c.ink : 'white' }} />
            )
          })}
        </View>
      ))}
    </View>
  )
}
const rules = [
  'Be respectful to every neighbour, guard and worker.|पड़ोसियों, गार्ड और कारीगरों का सम्मान करें।',
  'No ads, spam or chain forwards in the feed.|विज्ञापन, स्पैम या फ़ॉरवर्ड न डालें।',
  'Check before you post a safety alert.|सुरक्षा अलर्ट से पहले जाँचें।',
  'Never share anyone’s phone, flat or photos without consent.|बिना अनुमति किसी का नंबर, पता या तस्वीर साझा न करें।',
  'Disagree? Report it — don’t fight in comments.|असहमति पर रिपोर्ट करें, बहस न करें।',
]
const groups = [
  [
    ['22', UserPlus, 'Invite neighbours|पड़ोसी बुलाएँ', '2 joined from your invites|आपसे 2 लोग जुड़े'],
    ['48', House, 'Household|घर', '4 members · 3 helpers|4 सदस्य · 3 हेल्पर'],
    ['45', Bell, 'Emergency contacts|आपातकालीन संपर्क', '2 contacts|2 संपर्क'],
    ['53', Car, 'My vehicles|मेरे वाहन', '2 vehicles · 1 sticker active|2 वाहन · 1 स्टिकर सक्रिय'],
    [
      '46',
      Lock,
      'Privacy & data|गोपनीयता और डेटा',
      'Who can see your number and flat|आपका नंबर और घर कौन देख सकता है',
    ],
    ['W09', Briefcase, 'Switch to worker mode|कारीगर मोड में जाएँ', ''],
  ],
  [
    ['24', Settings, 'Settings|सेटिंग्स', 'Language, text size, notifications|भाषा, अक्षर, सूचनाएँ'],
    ['26', FileText, 'Help & policies|मदद और नीतियाँ', 'Community guidelines|समुदाय के नियम'],
    ['47', CircleHelp, 'Help & feedback|मदद और सुझाव', 'Contact us|संपर्क करें'],
    ['index', Search, 'Screen index|सभी स्क्रीन', 'Padosi · Lean v1'],
  ],
] as const
export default function Account() {
  const live = useSession(),
    me = live?.me,
    home = currentHome(me)
  const { id, toast, back, lang, hi, size, setSize } = useApp()
  const [tab, select] = useState(0),
    [reason, choose] = useState(2),
    [open, expand] = useState(-1)
  const demo = () => toast()
  if (id === '23')
    return (
      <Page title tab={4} hideBack>
        {live && me ? (
          <>
            <Card raised on="12">
              <Item
                avatar={me.name?.slice(0, 1) || '•'}
                title={me.name || 'Set up your profile|प्रोफ़ाइल बनाएँ'}
                sub={me.about || 'Edit profile|प्रोफ़ाइल बदलें'}
              />
            </Card>
            <Card>
              <Item
                icon={House}
                title={homeLabel(me, hi)}
                sub={
                  home?.status === 'verified'
                    ? 'Verified resident|सत्यापित निवासी'
                    : home
                      ? 'Verification in progress|सत्यापन जारी है'
                      : undefined
                }
                on={home ? '10' : '04'}
              />
              <Item icon={Lock} title="Signed-in devices|लॉग इन डिवाइस" on="devices" />
              <Link
                label="Refresh profile|प्रोफ़ाइल रीफ़्रेश करें"
                on={() => live.run(async () => live.apply(await live.api.me()))}
              />
            </Card>
          </>
        ) : (
          <>
            {' '}
            <Card on="12" raised>
              <Row>
                <Avatar name="AS" size={58} />
                <Stack style={{ gap: 4 }}>
                  <H>Anita Sharma|अनीता शर्मा</H>
                  <Sub>C-204 · Shanti Nagar, Jaipur|C-204 · शांति नगर, जयपुर</Sub>
                  <Badge text="✓ Verified resident|✓ सत्यापित निवासी" color={c.green} bg={c.mint} />
                </Stack>
              </Row>
            </Card>
          </>
        )}
        {groups.map((group, i) => (
          <Card key={i} raised>
            {group
              .filter(([on]) => !live || on !== 'index')
              .map(([on, I, title, sub], j) => (
                <React.Fragment key={on}>
                  {j > 0 && <Line />}
                  <Item
                    title={title}
                    sub={
                      me && on === 'W09' && !me.roles.includes('worker')
                        ? 'Adds worker to your account permanently|खाते में कारीगर की भूमिका स्थायी रूप से जुड़ेगी'
                        : live && ['22', '48', '45', '53'].includes(on)
                          ? 'Demo|डेमो'
                          : sub || undefined
                    }
                    icon={I}
                    on={live && on === 'W09' ? () => live.mode('worker') : on}
                    bg={[c.lilac, c.lilac, c.rose, c.cream, c.mint, c.lilac][j]}
                    color={[c.brand, c.brand, c.red, c.amber, c.green, c.brand][j]}
                  />
                </React.Fragment>
              ))}
          </Card>
        ))}
        <Btn
          kind="outline"
          label="Log out|लॉग आउट"
          on={live ? () => live.run(() => live.api.logout()) : '01b'}
        />
      </Page>
    )
  if (id === '24')
    return (
      <Page title tab={me?.active_mode === 'worker' ? undefined : 4}>
        <Sub>Language|भाषा</Sub>
        <Seg items={['English', 'हिंदी']} active={Number(hi)} change={(i) => lang(Boolean(i))} />
        <Sub>Text size|अक्षर का आकार</Sub>
        <Seg
          items={['Normal|सामान्य', 'Large|बड़ा', 'Extra large|बहुत बड़ा']}
          active={[1, 1.08, 1.16].indexOf(size)}
          change={(i) => setSize([1, 1.08, 1.16][i])}
        />
        <Sub>Preview · Water supply will stop at 2 pm today.|उदाहरण · आज 2 बजे पानी बंद होगा।</Sub>
        <Card raised>
          <Toggle
            label="Quiet hours|शांत समय"
            sub="10:00 pm – 7:00 am · SOS and urgent alerts still ring|रात 10 – सुबह 7 · SOS और ज़रूरी अलर्ट चालू"
          />
        </Card>
        <Card raised>
          <H>Notify me about|इनकी सूचना दें</H>
          {[
            'Notices from RWA|RWA नोटिस',
            'Updates on my complaints|मेरी शिकायतों की जानकारी',
            'New posts in Feed|नई पोस्ट',
            'Safety alerts|सुरक्षा अलर्ट',
          ].map((x, i) => (
            <Toggle key={x} label={x} initial={i !== 2} />
          ))}
        </Card>
      </Page>
    )
  if (id === '25')
    return (
      <Sheet
        background={
          <Page title="Post|पोस्ट" tab={0}>
            <Post />
          </Page>
        }
      >
        <H>{screens[id]}</H>
        <Sub>
          Your report is anonymous. The RWA moderator reviews it within 24 hours.|रिपोर्ट गुमनाम है। RWA 24 घंटे में
          जाँच करेगी।
        </Sub>
        {[
          'Spam or advertisement|स्पैम या विज्ञापन',
          'Abusive or hateful|अपमानजनक भाषा',
          'False information|गलत जानकारी',
          'Shares someone’s personal details|निजी जानकारी साझा की',
          'Something else|अन्य',
        ].map((v, i) => (
          <Tap key={i} on={() => choose(i)} style={s.row}>
            <Txt color={c.brand} size={20}>
              {reason === i ? '◉' : '○'}
            </Txt>
            <Txt>{v}</Txt>
          </Tap>
        ))}
        <Field placeholder="Add a note (optional)|टिप्पणी जोड़ें" />
        <Tick label="Also block this author|इस लेखक को ब्लॉक भी करें" />
        <Btn
          label="Submit report|रिपोर्ट भेजें"
          kind="danger"
          on={() => {
            back()
            toast()
          }}
        />
        <Btn label="Cancel|रद्द करें" kind="link" on={back} />
      </Sheet>
    )
  if (id === '26')
    return (
      <Page title tab={me?.active_mode === 'worker' ? undefined : 4}>
        <Seg items={['Guidelines|नियम', 'Privacy|गोपनीयता', 'Terms|शर्तें']} active={tab} change={select} />
        <H>{['Community guidelines|समुदाय के नियम', 'Privacy|गोपनीयता', 'Terms of use|उपयोग की शर्तें'][tab]}</H>
        <Sub>Last updated 1 Oct 2025|अंतिम अपडेट 1 अक्टूबर 2025</Sub>
        <Card>
          {(tab === 0
            ? rules
            : tab === 1
              ? [
                  'Neighbours see your block and name.|पड़ोसी नाम और ब्लॉक देखते हैं।',
                  'Control your information in Privacy & data.|गोपनीयता और डेटा में जानकारी सँभालें।',
                ]
              : [
                  'Use your own name and colony address.|अपना नाम और कॉलोनी का पता दें।',
                  'Follow the community guidelines.|समुदाय के नियम मानें।',
                ]
          ).map((v, i) => (
            <Row key={i}>
              <Avatar name={String(i + 1)} size={27} />
              <Txt flex>{v}</Txt>
            </Row>
          ))}
        </Card>
        <Card on="47" tone={c.cream}>
          <Item
            icon={UserRoundCheck}
            title="Grievance Officer|शिकायत अधिकारी"
            sub="Rohit Mehta · We reply within 7 days|रोहित मेहता · 7 दिन में जवाब"
          />
        </Card>
        <Link label="Help & feedback|मदद और सुझाव" on="47" />
      </Page>
    )
  if (id.startsWith('27')) {
    const update = id === '27a',
      down = id === '27b'
    return (
      <Page
        style={{ paddingTop: 55 }}
        footer={
          <>
            {down && <Btn kind="danger" label="SOS — call 112 · Demo|SOS — 112 · डेमो" on="43-offline" />}
            <Btn
              kind={down ? 'link' : 'primary'}
              label={update ? 'Update now|अपडेट करें' : 'Try again|फिर कोशिश करें'}
              on="14"
            />
            {update && <Sub center>About 20 MB|लगभग 20 MB</Sub>}
          </>
        }
      >
        <Stack style={s.center}>
          <Tile
            icon={update ? Upload : down ? Wrench : WifiOff}
            size={85}
            bg={down ? c.gold : c.brand}
            color="white"
            round
          />
          <Txt size={23} bold>
            {screens[id]}
          </Txt>
          <Sub center>
            {update
              ? 'Update Padosi to keep getting notices and safety alerts.|नोटिस और सुरक्षा अलर्ट के लिए ऐप अपडेट करें।'
              : down
                ? 'Padosi is under scheduled maintenance until 2:00 am.|रात 2 बजे तक रखरखाव जारी है।'
                : 'Check your connection. These still work without it.|कनेक्शन जाँचें। ये ऑफ़लाइन भी उपलब्ध हैं।'}
          </Sub>
        </Stack>
        {update ? (
          <Card>
            <H>What’s new in 2.4|2.4 में नया</H>
            {[
              'Pay bills with UPI, no fee|बिना शुल्क UPI से बिल भरें',
              'Faster SOS with live location|लोकेशन के साथ तेज़ SOS',
              'Hindi voice notes in Feed|फ़ीड में हिंदी वॉइस नोट',
            ].map((x) => (
              <Item title={x} key={x} icon={CheckCircle2} color={c.green} bg={c.mint} />
            ))}
          </Card>
        ) : down ? (
          <Note text="Demo only · Calls are disabled|डेमो · कॉल नहीं जाएगी" bg={c.rose} color={c.red} />
        ) : (
          <Card>
            <Item icon={Bell} title="Saved notices|सहेजे नोटिस" sub="3 notices|3 नोटिस" on="17" />
            <Item icon={Phone} title="Emergency numbers|आपातकालीन नंबर" on="20" />
            <Item icon={FileText} title="Your bill receipts|बिल की रसीदें" on="31" />
          </Card>
        )}
      </Page>
    )
  }
  if (id === '46')
    return (
      <Page title tab={me?.active_mode === 'worker' ? undefined : 4}>
        <Card raised>
          <Item title="Download my data|मेरा डेटा डाउनलोड करें" icon={Download} bg={c.mint} color={c.green} />
          <Sub>Get a copy of your profile, posts and bills.|प्रोफ़ाइल, पोस्ट और बिल की प्रति लें।</Sub>
          <Btn kind="outline" on={demo} label="Request export|कॉपी माँगें" />
        </Card>
        <Card raised>
          <H>Consent history|सहमति का इतिहास</H>
          {[
            'Location during SOS|SOS के दौरान लोकेशन',
            'Terms & privacy v2.3|शर्तें और गोपनीयता v2.3',
            'WhatsApp updates|WhatsApp अपडेट',
          ].map((x) => (
            <Item
              key={x}
              icon={CheckCircle2}
              title={x}
              sub="Allowed · 1 Nov 2025|स्वीकृत · 1 नवंबर 2025"
              bg={c.mint}
              color={c.green}
            />
          ))}
        </Card>
        <Card tone={c.rose}>
          <H>Delete my account|खाता हटाएँ</H>
          <Sub>Deletion preview · No account will be removed.|यह डेमो है। खाता नहीं हटेगा।</Sub>
          <Btn on={demo} kind="danger" label="Delete my data|मेरा डेटा हटाएँ" />
        </Card>
      </Page>
    )
  if (id === '47')
    return (
      <Page
        title
        tab={4}
        footer={
          <>
            <Btn label="Send|भेजें" on={demo} />
            <Sub center>We usually reply within 24 hours|आमतौर पर 24 घंटे में जवाब</Sub>
          </>
        }
      >
        <Field placeholder="Search help|मदद खोजें" />
        <Sub>Common questions|आम सवाल</Sub>
        <Card>
          {[
            'How do I pay my bill?|बिल कैसे भरें?',
            'Why is my account still pending?|खाता लंबित क्यों है?',
            'How does SOS work?|SOS कैसे काम करता है?',
            'Who can see my posts?|मेरी पोस्ट कौन देख सकता है?',
          ].map((v, i) => (
            <Stack key={i}>
              <Item title={v} on={() => expand(i === open ? -1 : i)} />
              {open === i && (
                <Sub>
                  {
                    [
                      'Open Bills and select a bill.|बिल खोलकर एक बिल चुनें।',
                      'Check your verification status on Home.|होम पर सत्यापन देखें।',
                      'SOS previews an alert to your emergency contacts.|SOS में संपर्कों को अलर्ट का डेमो दिखता है।',
                      'Verified neighbours in your colony.|आपकी कॉलोनी के सत्यापित पड़ोसी।',
                    ][i]
                  }
                </Sub>
              )}
            </Stack>
          ))}
        </Card>
        <Field
          label="Still need help? Write to us|मदद के लिए लिखें"
          multi
          value="I paid the water bill but it still shows as due.|पानी का बिल भर दिया पर अभी भी बकाया है।"
        />
        <Row>
          <Btn small icon={Camera} kind="outline" label="Photo|फ़ोटो" on={demo} />
          <Btn small icon={Mic} kind="outline" on={demo} label="Voice note|वॉइस नोट" />
        </Row>
      </Page>
    )
  const share = id === '55'
  return (
    <Page
      title
      tab={4}
      footer={
        <>
          <Btn label="Share on WhatsApp|WhatsApp पर भेजें" on={demo} />
          <Btn
            label={share ? 'More options|अन्य विकल्प' : 'More ways to share|अन्य तरीके'}
            kind={share ? 'outline' : 'link'}
            on={share ? '22' : '55'}
          />
        </>
      }
    >
      <Hero>
        {share && (
          <Row>
            <Avatar size={32} name="प" bg={c.gold} />
            <Txt color="white" bold>
              Padosi|पड़ोसी
            </Txt>
          </Row>
        )}
        <Txt color="white" size={20} bold>
          {share
            ? 'Shanti Nagar is on Padosi|शांति नगर पड़ोसी पर है'
            : 'Padosi works better when your whole colony is here|पूरी कॉलोनी जुड़ने से पड़ोसी और बेहतर बनता है'}
        </Txt>
        <Txt color="white">
          {share
            ? '142 families · 18 complaints solved this month|142 परिवार · इस महीने 18 शिकायतें हल'
            : '2 joined · 3 invited|2 जुड़े · 3 आमंत्रित'}
        </Txt>
        {share && <Note text="Join your neighbours · PDS-C204|अपने पड़ोसियों से जुड़ें · PDS-C204" bg={c.gold} />}
      </Hero>
      {share ? (
        <Note icon={Users} text="Your invite link is included automatically|आपका लिंक अपने आप जुड़ जाएगा" />
      ) : (
        <>
          <Card>
            <QR />
            <Sub center>Scan to join Shanti Nagar|शांति नगर से जुड़ने के लिए स्कैन करें</Sub>
            <Line />
            <Row>
              <Txt flex>padosi.app/i/C204</Txt>
              <Link label="Copy|कॉपी" on={demo} />
            </Row>
          </Card>
          <Sub>WhatsApp message (Hindi)|WhatsApp संदेश (हिंदी)</Sub>
          <Note
            bg={c.mint}
            color={c.green}
            text="हमारी कॉलोनी अब पड़ोसी ऐप पर है। नोटिस और ज़रूरी खबरों के लिए जुड़ें।"
          />
          <Link label="Invite from contacts|संपर्कों से बुलाएँ" on="contacts" />
        </>
      )}
    </Page>
  )
}
