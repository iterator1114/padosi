import { useEffect, useState } from 'react'
import { View, PanResponder } from 'react-native'
import {
  House,
  Shield,
  Phone,
  Clock,
  Users,
  CheckCircle2,
  Camera,
  Upload,
  FileText,
  Wrench,
  Play,
  MapPin,
  UserPlus,
  Bell,
  ArrowRight,
  Zap,
} from 'lucide-react-native'
import {
  Badge,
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
  Field,
  Tick,
  Lang,
  Progress,
  Space,
  Avatar,
  Chips,
  Note,
  Tile,
  Hero,
  Link,
  useApp,
  c,
  s,
  Action,
} from '../ui'
import { Route, screens } from '../routes'

function Splash() {
  const { go, preview } = useApp()
  useEffect(() => {
    if (!preview) {
      const t = setTimeout(() => go('01b'), 1400)
      return () => clearTimeout(t)
    }
  }, [])
  return (
    <Tap on="01b" style={s.grow}>
      <Hero
        style={{
          flex: 1,
          borderRadius: 0,
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
        }}
      >
        <View
          style={{
            position: 'absolute',
            width: 410,
            height: 410,
            backgroundColor: '#ffffff0e',
            top: -110,
            left: -170,
            borderRadius: 230,
          }}
        />
        <View
          style={{
            position: 'absolute',
            width: 160,
            height: 160,
            backgroundColor: '#ffffff12',
            top: 72,
            right: -30,
            borderRadius: 90,
          }}
        />
        <Tile size={96} icon={House} bg="white" />
        <Txt size={34} color="white" bold>
          Padosi|पड़ोसी
        </Txt>
        <Txt color="white">Your colony, together|अपनी कॉलोनी, एक साथ</Txt>
        <View style={{ position: 'absolute', bottom: 48 }}>
          <Txt color="white" size={13}>
            Made for Indian colonies|भारत की कॉलोनियों के लिए
          </Txt>
        </View>
      </Hero>
    </Tap>
  )
}
const intros = ['01b', '01c', '01d'] as const
function Intro() {
  const { id, go, preview } = useApp(),
    i = intros.indexOf(id as (typeof intros)[number])
  const move = (delta: number) => go(intros[(i + delta + 3) % 3])
  useEffect(() => {
    if (preview) return
    const timer = setTimeout(() => move(1), 3000)
    return () => clearTimeout(timer)
  }, [id])
  const pan = PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 20 && Math.abs(g.dy) < 25,
    onPanResponderRelease: (_, g) => move(g.dx < 0 ? 1 : -1),
  })
  return (
    <Page footer={<Btn label="Get started|शुरू करें" on="02" />}>
      <Row>
        <Tap on="index" label="Screen index|सभी स्क्रीन" style={s.row}>
          <Tile icon={House} bg={c.brand} color="white" size={40} />
          <H>Padosi|पड़ोसी</H>
        </Tap>
        <Space />
        <Lang />
      </Row>
      <Stack style={{ gap: 20 }}>
        <View
          {...pan.panHandlers}
          style={{
            backgroundColor: [c.lilac, c.cream, c.rose][i],
            aspectRatio: 1,
            maxHeight: 352,
            width: '100%',
            borderRadius: 30,
            padding: 22,
            alignSelf: 'center',
            justifyContent: 'center',
            gap: 14,
            overflow: 'hidden',
          }}
        >
          <View
            style={{
              backgroundColor: i === 2 ? '#f7d4d3' : '#ffffffab',
              position: 'absolute',
              alignSelf: 'center',
              height: '82%',
              aspectRatio: 1,
              borderRadius: 220,
              top: '8%',
            }}
          />
          {i === 0 ? (
            <>
              <Card raised style={{ marginHorizontal: 6 }}>
                <Row>
                  <Badge bg={c.rose} color={c.red} text="Urgent|ज़रूरी" />
                  <Sub>RWA notice|RWA नोटिस</Sub>
                </Row>
                <Txt bold>Water tank cleaning, Sunday 10–2|रविवार 10–2 टंकी की सफ़ाई</Txt>
                <Sub>64% of colony has read|64% पड़ोसियों ने पढ़ा</Sub>
              </Card>
              <Card raised style={{ ...s.row, alignSelf: 'center', padding: 9, borderRadius: 30, gap: 4 }}>
                <Badge text="ϟ Power on|ϟ बिजली चालू" bg={c.mint} color={c.green} />
                <Badge text="◷ Water at 6 PM|◷ शाम 6 बजे पानी" bg={c.cream} color={c.amber} />
              </Card>
            </>
          ) : i === 1 ? (
            <>
              <Card raised>
                <Item
                  avatar="RK"
                  title="Ramesh Kumar|रमेश कुमार"
                  sub="Electrician · Block A|इलेक्ट्रीशियन · ब्लॉक A"
                />
                <Row>
                  <Badge text="★ 4.8" bg={c.cream} color={c.amber} />
                  <Sub>32 neighbours recommend|32 पड़ोसियों की पसंद</Sub>
                </Row>
                <Row style={[s.center, { backgroundColor: c.brand, borderRadius: 12, padding: 10 }]}>
                  <Phone size={16} color="white" />
                  <Txt color="white">Call|कॉल करें</Txt>
                </Row>
              </Card>
              <Card raised style={{ marginLeft: 26, gap: 2 }}>
                <Txt size={14}>“Fixed our wiring in an hour!”|“एक घंटे में वायरिंग ठीक कर दी!”</Txt>
                <Sub>Sharma ji, Block C|शर्मा जी, ब्लॉक C</Sub>
              </Card>
            </>
          ) : (
            <>
              <View
                style={[
                  s.center,
                  {
                    alignSelf: 'center',
                    height: 146,
                    width: 146,
                    backgroundColor: '#f2b9ba',
                    borderRadius: 90,
                  },
                ]}
              >
                <Avatar name="SOS" size={100} bg={c.red} color="white" />
              </View>
              <Card raised>
                <Item
                  icon={CheckCircle2}
                  bg={c.mint}
                  color={c.green}
                  title="4 neighbours notified|4 पड़ोसियों को सूचना गई"
                  sub="RWA guard is on the way|गार्ड आ रहा है"
                />
              </Card>
            </>
          )}
        </View>
        <Txt bold size={26}>
          {
            [
              'Everything about your colony, in one place|अपनी कॉलोनी की हर बात, एक जगह',
              'Trusted helpers, recommended by neighbours|भरोसेमंद कारीगर, पड़ोसियों की पसंद',
              'Help in one tap, when it matters|मुसीबत में, एक टैप में मदद',
            ][i]
          }
        </Txt>
        <Txt color={c.muted}>
          {
            [
              'Notices, power and water updates, and neighbours’ posts. Nothing gets lost in WhatsApp again.|नोटिस, बिजली-पानी की खबर और पड़ोसियों की पोस्ट अब एक जगह।',
              'Electricians, plumbers and maids that people in your colony actually call.|अपनी कॉलोनी के लोगों के भरोसेमंद इलेक्ट्रीशियन, प्लंबर और घरेलू हेल्पर खोजें।',
              'SOS alerts verified neighbours and your RWA instantly. Only real residents can join.|SOS से सत्यापित पड़ोसियों और RWA को तुरंत अलर्ट करें।',
            ][i]
          }
        </Txt>
        <Row style={{ gap: 0 }}>
          {intros.map((x, j) => (
            <Tap
              key={x}
              label={screens[x]}
              on={x}
              style={[s.center, { width: j === i ? 32 : 21, height: 30 }]}
            >
              <View
                style={{
                  height: 8,
                  width: j === i ? 25 : 8,
                  borderRadius: 10,
                  backgroundColor: i === j ? c.brand : '#a1a1af',
                }}
              />
            </Tap>
          ))}
        </Row>
      </Stack>
    </Page>
  )
}
function OTP() {
  const { id, go, preview } = useApp(),
    wrong = id === '03-error'
  const [count, set] = useState(wrong || preview ? 6 : 0)
  useEffect(() => {
    if (wrong || preview) return
    const timer = setTimeout(() => (count === 6 ? go('03r') : set(count + 1)), count === 6 ? 1450 : 125)
    return () => clearTimeout(timer)
  }, [count])
  return (
    <Page
      step={1}
      footer={
        <Btn
          kind="link"
          label={wrong ? 'Try again|फिर कोशिश करें' : 'Taking you ahead…|आगे बढ़ें…'}
          on={wrong ? '03' : '03r'}
        />
      }
    >
      <H>Enter the 6-digit code|6 अंकों का कोड डालें</H>
      <Sub>Sent to +91 98765 43210|+91 98765 43210 पर भेजा गया</Sub>
      <Link label="Change number|नंबर बदलें" on="02" />
      <Row style={{ gap: 6 }}>
        {'482916'.split('').map((d, i) => (
          <Card
            key={i}
            style={[
              s.center,
              {
                flex: 1,
                height: 55,
                padding: 0,
                borderRadius: 10,
                borderColor: wrong ? c.red : i === count ? c.brand : c.line,
              },
            ]}
          >
            <H>{i < count ? d : ''}</H>
          </Card>
        ))}
      </Row>
      {wrong && <Txt color={c.red}>Wrong code. 2 attempts left.|गलत कोड। 2 प्रयास बाकी हैं।</Txt>}
      {count === 6 && (
        <Badge text="✓ Code detected automatically|✓ कोड अपने आप मिल गया" bg={c.mint} color={c.green} />
      )}
      <Sub>Resend code in 0:24|0:24 में कोड फिर भेजें</Sub>
    </Page>
  )
}
const permissions = {
  notifications: [
    Bell,
    'Stay up to date|हर खबर पाएं',
    'Get important notices, complaint updates and safety alerts from your colony.|कॉलोनी के नोटिस, शिकायत की जानकारी और सुरक्षा अलर्ट पाएँ।',
    'Allow notifications|सूचनाएँ चालू करें',
    'location',
  ],
  location: [
    MapPin,
    'Get help faster|जल्दी मदद पाएँ',
    'Share your location when you press SOS so responders can reach you.|SOS दबाने पर अपनी लोकेशन साझा करें ताकि मदद आप तक पहुँच सके।',
    'Allow location|लोकेशन की अनुमति दें',
    '14',
  ],
  contacts: [
    UserPlus,
    'Invite neighbours you know|अपने परिचितों को बुलाएँ',
    'Check which contacts live in your colony. Nothing is shared without your permission.|कॉलोनी में रहने वाले परिचितों को खोजें। आपकी अनुमति के बिना कुछ साझा नहीं होगा।',
    'Allow contacts|संपर्क की अनुमति दें',
    '22',
  ],
} as const
export default function Onboarding() {
  const { id, go, toast } = useApp()
  const [method, choose] = useState(0),
    [phone, edit] = useState(id === '02-error' ? '98765 432' : '98765 43210')
  const next = (on: Action, label = 'Continue|आगे बढ़ें') => <Btn label={label} on={on} />
  const skip = <Btn label="Skip for now|अभी छोड़ें" on="notifications" kind="link" />
  if (id === '01a') return <Splash />
  if (id.startsWith('01')) return <Intro />
  if (id in permissions) {
    const [Icon, title, body, label, target] = permissions[id as keyof typeof permissions]
    return (
      <Page
        style={s.center}
        footer={
          <>
            {next(target, label)}
            <Btn
              kind="outline"
              label={id === 'contacts' ? 'Share invite link instead|लिंक साझा करें' : 'Not now|अभी नहीं'}
              on={target}
            />
          </>
        }
      >
        <Tile icon={Icon} bg={c.green} color="white" size={82} round />
        <Txt bold size={23} center>
          {title}
        </Txt>
        <Txt center color={c.muted}>
          {body}
        </Txt>
      </Page>
    )
  }
  switch (id) {
    case '02':
    case '02-error':
      return (
        <Page
          step={1}
          footer={
            <>
              {next(() => {
                const ok = phone.replace(/\D/g, '').length === 10
                if (!ok && id === '02-error') toast('Enter 10 digits|10 अंक डालें')
                else go(ok ? '03' : '02-error')
              }, 'Send code|कोड भेजें')}
              <Sub center>or|या</Sub>
              <Btn kind="outline" label="Continue with WhatsApp|WhatsApp से जारी रखें" on="03" />
              <Tap on="26">
                <Sub center>
                  By continuing, you agree to our Terms and Privacy Policy|आगे बढ़कर आप हमारी शर्तें और गोपनीयता
                  नीति स्वीकार करते हैं।
                </Sub>
              </Tap>
            </>
          }
        >
          <Txt bold size={22}>
            What’s your mobile number?|आपका मोबाइल नंबर क्या है?
          </Txt>
          <Sub>We’ll send a 6-digit code by SMS.|हम SMS से 6 अंकों का कोड भेजेंगे।</Sub>
          <Row>
            <Txt bold>🇮🇳 +91</Txt>
            <View style={s.grow}>
              <Field value={phone} change={edit} numeric error={id === '02-error'} />
            </View>
          </Row>
          {id === '02-error' && (
            <Txt color={c.red}>Enter a valid 10-digit mobile number|सही 10 अंकों का मोबाइल नंबर डालें</Txt>
          )}
          <Row>
            <Shield size={18} color={c.brand} />
            <Sub>Your number is never shown to neighbours|आपका नंबर पड़ोसियों को नहीं दिखेगा</Sub>
          </Row>
        </Page>
      )
    case '03':
    case '03-error':
      return <OTP />
    case '03r':
      return (
        <Page right={<View />}>
          <Txt size={23} bold>
            How will you use Padosi?|आप पड़ोसी का इस्तेमाल कैसे करेंगे?
          </Txt>
          <Sub>You can switch any time from Profile|प्रोफ़ाइल से कभी भी बदल सकते हैं</Sub>
          {(
            [
              [
                '04',
                House,
                'My home is in a colony|मेरा घर कॉलोनी में है',
                'Notices, bills, complaints, safety and trusted workers|नोटिस, बिल, शिकायतें, सुरक्षा और भरोसेमंद कारीगर',
              ],
              [
                'W04',
                Wrench,
                'I work in people’s homes|मैं लोगों के घरों में काम करता हूँ',
                'Plumber, electrician, house help, cook, driver… get calls from residents.|प्लंबर, बिजली, सफ़ाई, खाना बनाना, ड्राइवर… निवासियों से काम पाएँ।',
              ],
            ] as const
          ).map(([on, Icon, title, body]) => (
            <Card key={on} on={on} style={{ minHeight: 204, justifyContent: 'center', gap: 20, padding: 20 }}>
              <Row>
                <Tile icon={Icon} size={56} />
                <Space />
                <Tile icon={ArrowRight} round size={35} bg={c.brand} color="white" />
              </Row>
              <H>{title}</H>
              <Txt color={c.muted}>{body}</Txt>
            </Card>
          ))}
          <Btn icon={Play} kind="link" label="Tap to hear both options|दोनों विकल्प सुनें" on={() => toast()} />
        </Page>
      )
    case '04':
      return (
        <Page
          step={2}
          footer={
            <>
              {next('06', 'Yes, this is my colony|हाँ, यही मेरी कॉलोनी है')}
              <Btn label="Search another colony|दूसरी कॉलोनी खोजें" kind="link" on="05" />
            </>
          }
        >
          <H>Is this your colony?|क्या यह आपकी कॉलोनी है?</H>
          <Sub>We found it from your invite link|आपके इनवाइट लिंक से मिली</Sub>
          <Card raised on="06" style={{ padding: 0, overflow: 'hidden' }}>
            <View style={[s.center, { backgroundColor: c.lilac, height: 132 }]}>
              {[18, 63, 83].map((x) => (
                <View
                  key={x}
                  style={{
                    position: 'absolute',
                    left: (x + '%') as `${number}%`,
                    width: 10,
                    height: 132,
                    backgroundColor: 'white',
                  }}
                />
              ))}
              {[36, 92].map((y) => (
                <View
                  key={y}
                  style={{
                    position: 'absolute',
                    top: y,
                    height: 12,
                    width: '100%',
                    backgroundColor: 'white',
                  }}
                />
              ))}
              <Tile icon={MapPin} bg={c.brand} color="white" size={52} round />
            </View>
            <Stack style={{ padding: 20 }}>
              <Row>
                <H>Shanti Nagar|शांति नगर</H>
                <Space />
                <Badge text="RWA active|RWA सक्रिय" bg={c.mint} color={c.green} />
              </Row>
              <Sub>Sector 12, Dwarka, New Delhi|सेक्टर 12, द्वारका, नई दिल्ली</Sub>
              <Row>
                <Avatar name="AK" size={30} />
                <Avatar name="SR" size={30} bg={c.cream} />
                <Sub>412 families already here|412 परिवार जुड़ चुके हैं</Sub>
              </Row>
            </Stack>
          </Card>
        </Page>
      )
    case '05':
      return (
        <Page step={2} footer={next('04', 'Request this colony|कॉलोनी जोड़ने का अनुरोध करें')}>
          <H>Can’t find your colony?|कॉलोनी नहीं मिल रही?</H>
          <Sub>
            Tell us and we’ll add it. We’ll message you on WhatsApp when it’s ready.|हमें बताएँ। जुड़ने पर आपको
            WhatsApp पर सूचना मिलेगी।
          </Sub>
          <Field
            label="Colony / society name|कॉलोनी या सोसाइटी"
            value="Green Park Extension|ग्रीन पार्क एक्सटेंशन"
          />
          <Row>
            <View style={s.grow}>
              <Field label="City|शहर" value="New Delhi|नई दिल्ली" />
            </View>
            <View style={s.grow}>
              <Field label="Pincode|पिन कोड" value="110016" numeric />
            </View>
          </Row>
          <Sub>I am|मैं हूँ</Sub>
          <Chips items={['A resident|निवासी', 'RWA member|RWA सदस्य']} />
        </Page>
      )
    case '06':
      return (
        <Page step={3} footer={next('07')}>
          <H>Tell us about your home|अपने घर के बारे में बताएँ</H>
          <Link label="⌂  Shanti Nagar|⌂  शांति नगर" on="04" />
          <Row>
            <View style={s.grow}>
              <Field label="Block / Tower|ब्लॉक / टावर" value="C" />
            </View>
            <View style={s.grow}>
              <Field label="House / Flat no.|मकान / फ्लैट नं." value="204" />
            </View>
          </Row>
          <Note
            icon={Shield}
            text="Only your RWA sees your flat number. Neighbours see just your block.|फ्लैट नंबर केवल RWA देखती है। पड़ोसी सिर्फ़ ब्लॉक देखेंगे।"
          />
          <Sub>I am|मैं हूँ</Sub>
          <Chips items={['Owner|मालिक', 'Tenant|किरायेदार', 'Family member|परिवार का सदस्य']} />
          <Tick label="I agree to share these details with my RWA for verification|मैं सत्यापन के लिए ये जानकारी RWA से साझा करने पर सहमत हूँ।" />
        </Page>
      )
    case '07':
      return (
        <Page
          step={3}
          footer={
            <>
              {next(
                (['09', '08', '10'] as Route[])[method],
                [
                  'Send request on WhatsApp|WhatsApp पर अनुरोध भेजें',
                  'Upload a document|दस्तावेज़ अपलोड करें',
                  'Request approval|अनुमोदन माँगें',
                ][method],
              )}
              <Btn kind="link" label="Explore the app meanwhile|तब तक ऐप देखें" on="14" />
            </>
          }
        >
          <H>Last step: get verified|आखिरी कदम, पुष्टि करें</H>
          <Sub>
            Verified residents can post, see the directory and use SOS.|सत्यापित निवासी पोस्ट कर सकते हैं, डायरेक्टरी
            देख सकते हैं और SOS इस्तेमाल कर सकते हैं।
          </Sub>
          {[Users, FileText, Shield].map((Icon, i) => (
            <Card key={i} selected={method === i} on={() => choose(i)}>
              <Item
                icon={Icon}
                title={
                  [
                    'Ask 2 neighbours|2 पड़ोसियों से पूछें',
                    'Upload a document|दस्तावेज़ अपलोड करें',
                    'RWA approval|RWA से मंज़ूरी',
                  ][i]
                }
                sub={
                  [
                    'Fastest · usually under 1 hour|सबसे तेज़ · लगभग 1 घंटा',
                    'Bill, rent agreement or ID|बिल, किरायानामा या पहचान पत्र',
                    'RWA admin checks in 24 hrs|24 घंटे में जाँच',
                  ][i]
                }
                end={
                  <Txt color={c.brand} size={22}>
                    {method === i ? '◉' : '○'}
                  </Txt>
                }
              />
            </Card>
          ))}
        </Page>
      )
    case '08':
      return (
        <Page step={3} footer={next('10', 'Submit for verification|सत्यापन के लिए भेजें')}>
          <H>Upload a document|दस्तावेज़ अपलोड करें</H>
          <Sub>Any one document that shows this address|इस पते का कोई भी प्रमाण</Sub>
          <Chips
            items={[
              'Electricity bill|बिजली बिल',
              'Rent agreement|किरायानामा',
              'ID with address|पते वाली आईडी',
            ]}
          />
          <Card raised>
            <Item
              icon={FileText}
              title="Electricity bill Nov.jpg"
              sub="Uploading · 70% · 1.2 MB|अपलोड जारी · 70% · 1.2 MB"
            />
            <Progress fraction={0.7} />
          </Card>
          <Row>
            {[Camera, Upload].map((Icon, i) => (
              <Card on={() => toast()} style={[s.grow, s.center, { borderStyle: 'dashed' }]} key={i}>
                <Icon color={c.brand} />
                <Txt>{i ? 'Gallery|गैलरी' : 'Camera|कैमरा'}</Txt>
              </Card>
            ))}
          </Row>
          <Note
            icon={Shield}
            text="Only your RWA admin sees this document, and only to verify you.|सिर्फ़ RWA एडमिन इसे सत्यापन के लिए देखेंगे।"
          />
        </Page>
      )
    case '09':
      return (
        <Page
          step={3}
          footer={
            <>
              {next('10', 'Share link on WhatsApp|WhatsApp पर लिंक भेजें')}
              <Btn kind="link" label="Send to Anita Verma|अनीता वर्मा को भेजें" on="10" />
            </>
          }
        >
          <H>Ask 2 neighbours to confirm|2 पड़ोसियों से पुष्टि करवाएँ</H>
          <Sub>
            They get a WhatsApp message. One tap from them and you’re verified.|वे WhatsApp पर एक टैप में पुष्टि कर
            सकते हैं।
          </Sub>
          <Card raised>
            <Txt bold>1 of 2 confirmed|2 में से 1 ने पुष्टि की</Txt>
            <Item
              avatar="SJ"
              title="Sharma ji|शर्मा जी"
              end={<Badge text="Confirmed|पुष्टि हुई" bg={c.mint} color={c.green} />}
            />
            <Item
              avatar="MJ"
              title="Mehta ji|मेहता जी"
              end={<Badge text="Waiting|इंतज़ार" bg={c.cream} color={c.amber} />}
            />
          </Card>
          <Txt bold>Pick verified neighbours|सत्यापित पड़ोसी चुनें</Txt>
          <Field placeholder="Search by name or block|नाम या ब्लॉक खोजें" />
          <Tick label="Anita Verma · Block C|अनीता वर्मा · ब्लॉक C" />
          <Tick label="Rohit Gupta · Block C|रोहित गुप्ता · ब्लॉक C" initial={false} />
        </Page>
      )
    case '10':
      return (
        <Page
          right={<View />}
          footer={
            <>
              {next('14', 'Go to Home|होम पर जाएँ')}
              <Btn kind="link" label="Change verification method|सत्यापन का तरीका बदलें" on="07" />
            </>
          }
        >
          <View style={s.center}>
            <Tile icon={Clock} size={75} bg={c.cream} color={c.amber} round />
          </View>
          <Txt center bold size={22}>
            We’re checking your details|आपकी जानकारी की जाँच जारी है
          </Txt>
          <Sub center>
            This usually takes less than an hour. We’ll notify you.|आमतौर पर एक घंटे से कम लगता है। हम आपको बताएँगे।
          </Sub>
          <Card raised>
            {[
              'Home details submitted|घर की जानकारी मिली',
              'Sharma ji confirmed|शर्मा जी ने पुष्टि की',
              'Waiting for 1 more neighbour|एक और पड़ोसी का इंतज़ार',
            ].map((v, i) => (
              <Item
                key={v}
                title={v}
                icon={i === 2 ? Clock : CheckCircle2}
                bg={i === 2 ? c.cream : c.mint}
                color={i === 2 ? c.amber : c.green}
              />
            ))}
          </Card>
          <Txt bold>Meanwhile, you can|तब तक आप</Txt>
          <Item title="Read RWA notices|RWA नोटिस पढ़ें" icon={Bell} on="17" />
          <Item title="Check power and water status|बिजली और पानी देखें" icon={Zap} on="19" />
          <Item title="Use emergency numbers|ज़रूरी नंबर देखें" icon={Phone} on="20" />
          <Link label="Set up your profile|प्रोफ़ाइल बनाएँ" on="12" />
        </Page>
      )
    case '12':
      return (
        <Page
          right={<View />}
          footer={
            <>
              {next('13', 'Save and continue|सेव करके आगे बढ़ें')}
              {skip}
            </>
          }
        >
          <H>Set up your profile|प्रोफ़ाइल बनाएँ</H>
          <Sub>
            Neighbours see your name and block, never your phone number.|पड़ोसी नाम और ब्लॉक देखेंगे, नंबर नहीं।
          </Sub>
          <Row>
            <Avatar name="PS" size={76} />
            <Link label="Add photo|फ़ोटो जोड़ें" on={() => toast()} />
          </Row>
          <Field label="Your name|आपका नाम" value="Priya Sharma|प्रिया शर्मा" />
          <Field
            label="About you (optional)|अपने बारे में (वैकल्पिक)"
            value="Teacher · living here since 2015|शिक्षिका · 2015 से यहाँ"
          />
          <Row>
            <Txt flex bold>
              App language|ऐप की भाषा
            </Txt>
            <Lang />
          </Row>
        </Page>
      )
    default:
      return (
        <Page
          right={<View />}
          footer={
            <>
              {next('notifications', 'Invite on WhatsApp|WhatsApp पर बुलाएँ')}
              {skip}
            </>
          }
        >
          <H>Add your family|अपना परिवार जोड़ें</H>
          <Sub>
            Family members can use Padosi for the same home.|परिवार के सदस्य इसी घर से पड़ोसी इस्तेमाल कर सकते हैं।
          </Sub>
          {[
            ['PS', 'Priya Sharma|प्रिया शर्मा', 'You · Owner|आप · मालिक'],
            ['RS', 'Rahul Sharma|राहुल शर्मा', 'Spouse|जीवनसाथी'],
            ['KD', 'Kamla Devi|कमला देवी', 'Mother · Senior|माता · वरिष्ठ'],
          ].map(([a, b, d], i) => (
            <Card key={a}>
              <Item avatar={a} title={b} sub={d} bg={[c.lilac, c.cream, c.mint][i]} />
            </Card>
          ))}
          <Card style={{ borderStyle: 'dashed' }} on="contacts">
            <Item icon={UserPlus} title="Add a family member|सदस्य जोड़ें" />
          </Card>
        </Page>
      )
  }
}
