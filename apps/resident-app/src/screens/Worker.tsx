import { useSession } from '../api/session'
import React, { useState } from 'react'
import { View } from 'react-native'
import {
  Shield,
  Phone,
  Clock,
  Users,
  CheckCircle2,
  FileText,
  MapPin,
  Zap,
  CreditCard,
  CircleHelp,
  Lock,
  UserRound,
  ArrowLeftRight,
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
  Progress,
  Avatar,
  Chips,
  Note,
  Tile,
  Link,
  useApp,
  c,
  s,
  Action,
  Badge,
  Toggle,
} from '../ui'
import { Route, screens } from '../routes'

import { QR } from './Account'
import { Stars } from './Directory'
const name = 'Ramesh Kumar|रमेश कुमार'
const skills = 'Plumber · AC repair|प्लंबर · एसी मरम्मत'
const calls = [
  [
    'NJ',
    'Neha Joshi|नेहा जोशी',
    'C-207, Shanti Nagar|C-207, शांति नगर',
    'Tap leaking · 10 min ago|नल लीक · 10 मिनट पहले',
    'Missed|छूट गई',
  ],
  [
    'AV',
    'Amit Verma|अमित वर्मा',
    'B-114, Shanti Nagar|B-114, शांति नगर',
    'AC service · 2 hrs ago|एसी सर्विस · 2 घंटे पहले',
    'Talked 4 min|4 मिनट बात',
  ],
  [
    'SR',
    'Sunita Rao|सुनीता राव',
    'D-005, Sector 11|D-005, सेक्टर 11',
    'Pipe leak · Yesterday|पाइप लीक · कल',
    'Talked 2 min|2 मिनट बात',
  ],
  [
    'KM',
    'Karan Mehta|करण मेहता',
    'A-302, Sector 11|A-302, सेक्टर 11',
    'Bathroom fitting · 2 days ago|बाथरूम फिटिंग · 2 दिन पहले',
    'Missed|छूट गई',
  ],
]
const menu = [
  ['24', FileText, 'Language|भाषा', 'English|हिंदी'],
  ['W08', CreditCard, 'My plan|मेरा प्लान', 'Monthly · renews 5 Jan|मासिक · 5 जनवरी'],
  ['W05', MapPin, 'Areas and rates|इलाके और रेट', '3 colonies|3 कॉलोनियाँ'],
  ['W05', Zap, 'Availability|उपलब्धता', 'Mon–Sat · 9 AM – 7 PM|सोम–शनि · सुबह 9 – शाम 7'],
  ['47', CircleHelp, 'Help|मदद', 'Call or WhatsApp us|कॉल या WhatsApp करें'],
  ['26', Lock, 'Terms and privacy|शर्तें और गोपनीयता', ''],
] as const
export default function Worker() {
  const live = useSession(),
    me = live?.me
  const { id, toast, t } = useApp(),
    [option, set] = useState(0)
  const demo = () => toast()
  const next = (on: Action, label = 'Save and continue|सेव करके आगे बढ़ें') => <Btn on={on} label={label} />
  const title = (
    <Txt size={22} bold>
      {screens[id]}
    </Txt>
  )
  switch (id) {
    case 'W04':
      return (
        <Page step={1} total={4} footer={next('W05')}>
          {title}
          <Item
            icon={UserRound}
            on={demo}
            title="Add photo|फ़ोटो जोड़ें"
            sub="A clear face photo gets more calls|साफ़ फ़ोटो से ज़्यादा कॉल मिलती हैं"
          />
          <Field label="Name|नाम" value={name} />
          <Sub>What work do you do? (choose all)|आप क्या काम करते हैं? (सभी चुनें)</Sub>
          <Chips
            multi
            additional={[3]}
            items={[
              'Plumber|प्लंबर',
              'Electrician|इलेक्ट्रीशियन',
              'Carpenter|बढ़ई',
              'AC repair|एसी मरम्मत',
              'Painter|पेंटर',
              'House help|घरेलू मदद',
              'Cook|रसोइया',
              'Driver|ड्राइवर',
              'Car cleaning|गाड़ी धुलाई',
            ]}
          />
          <Sub>Experience|अनुभव</Sub>
          <Chips items={['Under 2 yrs|2 साल से कम', '2–5 yrs|2–5 साल', '5+ yrs|5+ साल']} initial={2} />
        </Page>
      )
    case 'W05':
      return (
        <Page step={2} total={4} footer={next('W06')}>
          {title}
          <Sub>Colonies you work in|जहाँ आप काम करते हैं</Sub>
          {[
            'Shanti Nagar · Sector 12, Dwarka|शांति नगर · सेक्टर 12, द्वारका',
            'Sector 11 · Dwarka|सेक्टर 11 · द्वारका',
            'Sector 14 · Dwarka|सेक्टर 14 · द्वारका',
          ].map((v, i) => (
            <Card key={i} style={{ borderColor: i < 2 ? c.brand : c.line }}>
              <Tick label={v} initial={i < 2} />
            </Card>
          ))}
          <Link label="+ Add colony|+ कॉलोनी जोड़ें" on={demo} />
          <Sub>Your rates|आपके रेट</Sub>
          <Card>
            {['Visit charge|विज़िट शुल्क', 'Tap repair|नल मरम्मत', 'AC service|एसी सर्विस'].map((x, i) => (
              <Item title={x} key={i} end={<Badge text={['₹100', '₹150', '₹450'][i]} bg={c.soft} />} />
            ))}
          </Card>
          <Sub>Residents see these before they call|निवासी कॉल से पहले रेट देखेंगे</Sub>
          <Field
            label="When are you free?|कब उपलब्ध हैं?"
            value="Mon–Sat · 9 AM – 7 PM|सोम–शनि · सुबह 9 – शाम 7"
          />
        </Page>
      )
    case 'W06':
      return (
        <Page
          step={3}
          total={4}
          footer={next(
            'W07',
            option ? 'Upload ID|आईडी अपलोड करें' : 'Continue with DigiLocker|DigiLocker से आगे बढ़ें',
          )}
        >
          {title}
          <Sub>Verified workers get 3× more calls|सत्यापित कारीगरों को 3 गुना ज़्यादा कॉल</Sub>
          <Card selected={option === 0} on={() => set(0)}>
            <Item icon={Shield} title="DigiLocker" />
            <Badge text="Fastest · 2 min|सबसे तेज़ · 2 मिनट" color={c.green} bg={c.mint} />
            <Txt>
              Aadhaar is checked through the government app. No photo upload needed.|आधार की जाँच सरकारी ऐप से
              होती है। फ़ोटो की ज़रूरत नहीं।
            </Txt>
          </Card>
          <Card selected={option === 1} on={() => set(1)}>
            <Item icon={FileText} title="Upload a photo of your ID|आईडी की फ़ोटो दें" />
            <Sub>
              Aadhaar, Voter ID or Driving licence · checked within 1 day|आधार, वोटर कार्ड या ड्राइविंग लाइसेंस · 1
              दिन में जाँच
            </Sub>
          </Card>
          <Tick label="I agree that Padosi can check my name and photo. My ID number is never shown to anyone.|मैं नाम और फ़ोटो की जाँच की अनुमति देता हूँ। आईडी नंबर किसी को नहीं दिखेगा।" />
        </Page>
      )
    case 'W07':
      return (
        <Page title hideBack footer={next('W08', 'Meanwhile, choose a plan|तब तक प्लान चुनें')}>
          <Note
            icon={Zap}
            bg={c.cream}
            color={c.amber}
            text="Usually done within 1 day. We’ll send you an SMS.|आमतौर पर एक दिन में हो जाता है। SMS से बताएँगे।"
          />
          <Card>
            <Item
              icon={CheckCircle2}
              bg={c.mint}
              color={c.green}
              title="ID submitted|आईडी मिली"
              sub="Today, 11:20 AM|आज सुबह 11:20"
            />
            <Item
              icon={Clock}
              bg={c.cream}
              color={c.amber}
              title="Padosi team check|पड़ोसी की जाँच"
              sub="In progress|जारी है"
              on="W07b"
            />
            <Item avatar="3" title="Verified badge on your profile|प्रोफ़ाइल पर सत्यापित बैज" />
          </Card>
          <Card>
            <Item
              icon={Shield}
              title="Get the Police verified badge|पुलिस सत्यापन बैज लें"
              sub="Optional · residents trust it more|वैकल्पिक · भरोसा बढ़ता है"
            />
            <Btn on={demo} kind="outline" label="Request police check|पुलिस जाँच माँगें" />
          </Card>
        </Page>
      )
    case 'W07b':
      return (
        <Page
          title
          hideBack
          footer={
            <>
              {next('W06', 'Upload again|फिर अपलोड करें')}
              <Btn label="Call Padosi help|पड़ोसी से मदद लें" kind="outline" on="47" />
            </>
          }
        >
          <Note
            text="The photo is blurry and the name on the ID doesn’t match your profile.|फ़ोटो धुंधली है और नाम प्रोफ़ाइल से मेल नहीं खाता।"
            bg={c.rose}
            color={c.red}
          />
          <H>What to fix|क्या ठीक करें</H>
          <Card>
            {[
              'Take the photo in good light|अच्छी रोशनी में फ़ोटो लें',
              'Show all four corners of the card|कार्ड के चारों कोने दिखाएँ',
              'Name should match: Ramesh Kumar|नाम रमेश कुमार होना चाहिए',
            ].map((v, i) => (
              <Item key={i} avatar={String(i + 1)} title={v} />
            ))}
          </Card>
        </Page>
      )
    case 'W08':
      return (
        <Page
          step={4}
          total={4}
          footer={
            <>
              {next('W09', 'Start free trial|मुफ़्त शुरू करें')}
              <Sub center>
                Cancel anytime. We’ll remind you 3 days before.|कभी भी रोकें। 3 दिन पहले याद दिलाएँगे।
              </Sub>
            </>
          }
        >
          {title}
          <Sub>First month is free for everyone|पहला महीना सबके लिए मुफ़्त</Sub>
          <Note
            text="30 days free · no payment today|30 दिन मुफ़्त · आज भुगतान नहीं"
            icon={CheckCircle2}
            bg={c.mint}
            color={c.green}
          />
          {[0, 1].map((i) => (
            <Card key={i} selected={option === i} on={() => set(i)}>
              <Row>
                <Txt bold flex>
                  {i ? 'Pay per call|प्रति कॉल' : 'Monthly|मासिक'}
                </Txt>
                {!i && <Badge text="Most chosen|सबसे लोकप्रिय" bg={c.brand} color="white" />}
              </Row>
              <Row>
                <Txt size={27} bold>
                  {i ? '₹15' : '₹199'}
                </Txt>
                <Sub>{i ? '/ call|/ कॉल' : '/ month|/ महीना'}</Sub>
              </Row>
              <Txt>
                {i
                  ? '✓  Pay only when a resident calls|✓  निवासी की कॉल पर ही भुगतान'
                  : '✓  Unlimited calls from residents|✓  निवासियों के असीमित कॉल'}
              </Txt>
              <Txt>
                {i
                  ? '✓  Good if you get fewer calls|✓  कम कॉल के लिए अच्छा'
                  : '✓  Your profile is shown first|✓  आपकी प्रोफ़ाइल पहले दिखेगी'}
              </Txt>
            </Card>
          ))}
          <Sub>After the trial, pay by UPI · PhonePe, Google Pay, Paytm|बाद में UPI से भुगतान करें</Sub>
        </Page>
      )
    case 'W09':
      return (
        <Page tab={0}>
          <Row>
            <Avatar name={me ? me.name?.slice(0, 1) || '•' : 'RK'} color="white" bg={c.brand} size={50} />
            <Stack style={{ flex: 1, gap: 4 }}>
              <H>
                {me ? [t('Namaste|नमस्ते'), me.name].filter(Boolean).join(', ') : 'Namaste, Ramesh|नमस्ते, रमेश'}
              </H>
              {me ? (
                <Sub>Demo jobs and earnings|काम और कमाई डेमो हैं</Sub>
              ) : (
                <Badge text="✓ Verified|✓ सत्यापित" color={c.green} bg={c.mint} />
              )}
            </Stack>
            <Tap on="W13" label="Pass|पास">
              <FileText color={c.ink} />
            </Tap>
          </Row>
          <Card>
            <Toggle label="Available for work today|आज काम के लिए उपलब्ध" />
          </Card>
          <Row>
            {['12', '4.6', '3'].map((n, i) => (
              <Card
                on={(['W10', 'W11', 'W13'] as Route[])[i]}
                key={n}
                style={{ flex: 1, padding: 9, gap: 6 }}
              >
                <Txt bold size={22}>
                  {n}
                </Txt>
                <Sub>{['Weekly calls|इस हफ़्ते कॉल', 'Rating|रेटिंग', 'Homes|घर'][i]}</Sub>
              </Card>
            ))}
          </Row>
          <Card tone={c.rose} style={{ borderWidth: 0 }}>
            <Row>
              <Phone color={c.red} size={20} />
              <Txt color={c.red} bold>
                Missed call · Neha J, C-207|छूटी कॉल · नेहा, C-207
              </Txt>
            </Row>
            {next('W10', 'Call back|वापस कॉल करें')}
          </Card>
          <Card>
            <Txt bold>Profile 80% complete|प्रोफ़ाइल 80% पूरी</Txt>
            <Progress fraction={0.8} />
            <Sub>Add 2 photos of your work to get more calls|ज़्यादा कॉल के लिए काम की 2 फ़ोटो जोड़ें</Sub>
            <Btn kind="outline" on="W04" label={me ? 'Edit profile|प्रोफ़ाइल बदलें' : 'Add photos|फ़ोटो जोड़ें'} />
          </Card>
          <Tap on="W08">
            <Note text="Free trial · 18 days left|मुफ़्त ट्रायल · 18 दिन बाकी" bg={c.cream} color={c.amber} />
          </Tap>
        </Page>
      )
    case 'W10':
      return (
        <Page tab={1} title hideBack>
          <Sub>Residents who called you|जिन निवासियों ने आपको कॉल किया</Sub>
          <Chips items={['All · 12|सभी · 12', 'Missed · 2|छूटी · 2', 'This week|इस हफ़्ते']} change={set} />
          {calls.map(([a, b, d, v, status], i) => {
            const missed = i === 0 || i === 3
            return option === 1 && !missed ? null : (
              <Card key={a}>
                <Row>
                  <Avatar name={a} />
                  <View style={s.grow}>
                    <Txt bold>{b}</Txt>
                    <Sub>{d}</Sub>
                  </View>
                  <Tap label="Call|कॉल" on={demo}>
                    <Tile
                      icon={Phone}
                      round
                      bg={missed ? c.brand : c.lilac}
                      color={missed ? 'white' : c.brand}
                    />
                  </Tap>
                </Row>
                <Row>
                  <Txt flex size={13}>
                    {v}
                  </Txt>
                  <Badge text={status} bg={missed ? c.rose : c.mint} color={missed ? c.red : c.green} />
                </Row>
              </Card>
            )
          })}
          <Sub center>
            Numbers stay hidden for privacy. Calls go through Padosi.|नंबर निजी रहता है। कॉल पड़ोसी से होती है।
          </Sub>
        </Page>
      )
    case 'W11':
      return (
        <Page title hideBack tab={2}>
          <Card>
            <Row>
              <Stack style={[s.center, { gap: 5 }]}>
                <Txt bold size={34}>
                  4.6
                </Txt>
                <Stars />
                <Sub>from 23 reviews|23 समीक्षाएँ</Sub>
              </Stack>
              <Stack style={s.grow}>
                {[16, 5, 1, 1, 0].map((v, i) => (
                  <Row key={i}>
                    <Sub>{5 - i}</Sub>
                    <View style={s.grow}>
                      <Progress fraction={v / 16} color={c.gold} />
                    </View>
                    <Sub>{v}</Sub>
                  </Row>
                ))}
              </Stack>
            </Row>
          </Card>
          {['Neha J · C-207|नेहा · C-207', 'Amit V · B-114|अमित · B-114'].map((v, i) => (
            <Card key={v}>
              <Row>
                <Txt flex bold>
                  {v}
                </Txt>
                <Stars rating={5 - i} />
              </Row>
              <Txt>
                {i
                  ? 'Good work, a little costly.|काम अच्छा था, थोड़ा महँगा।'
                  : 'Came on time and fixed the leak in 20 minutes. Very polite.|समय पर आकर 20 मिनट में नल ठीक किया। व्यवहार बहुत अच्छा था।'}
              </Txt>
              {i ? (
                <Note
                  text="Your reply: Thank you sir, I will give a discount next time.|आपका जवाब: धन्यवाद सर, अगली बार छूट दूँगा।"
                  bg={c.soft}
                  color={c.muted}
                />
              ) : (
                <Link label="▶  Reply by voice|▶  बोलकर जवाब दें" on={demo} />
              )}
            </Card>
          ))}
        </Page>
      )
    case 'W12':
      return (
        <Page title tab={4} hideBack>
          <Card>
            <Row>
              <Avatar name={me ? me.name?.slice(0, 1) || '•' : 'RK'} size={58} color="white" bg={c.brand} />
              <View style={s.grow}>
                <H>{me ? me.name || t('Your profile|आपकी प्रोफ़ाइल') : name}</H>
                <Sub>{me ? me.about || 'Worker|कारीगर' : skills}</Sub>
                <Link label="Edit profile|प्रोफ़ाइल बदलें" on="W04" />
              </View>
            </Row>
          </Card>
          {me && !me.roles.includes('resident') && (
            <Sub>Switching adds the resident role permanently.|बदलने पर निवासी की भूमिका स्थायी रूप से जुड़ेगी।</Sub>
          )}
          <Btn
            kind="outline"
            label="Switch to resident mode|निवासी मोड में जाएँ"
            icon={ArrowLeftRight}
            on={live ? () => live.mode('resident') : '14'}
          />
          <Card>
            {menu.map(([on, I, v, sub], i) => (
              <React.Fragment key={v}>
                {i > 0 && <Line />}
                <Item icon={I} title={v} sub={sub || undefined} on={on} bg="white" color={c.ink} />
              </React.Fragment>
            ))}
          </Card>
          {live && <Item icon={Lock} title="Signed-in devices|लॉग इन डिवाइस" on="devices" />}
          <Link label="Log out|लॉग आउट" on={live ? () => live.run(() => live.api.logout()) : '01b'} />
        </Page>
      )
    case 'W13':
      return (
        <Page title hideBack tab={3} footer={next('W14', 'Share pass|पास साझा करें')}>
          <Sub>
            {me
              ? 'Sample pass only. This does not verify your identity.|डेमो पास। पहचान का प्रमाण नहीं है।'
              : 'Show this at the gate or to a new home|गेट पर या नए घर में दिखाएँ'}
          </Sub>
          <Card tone={c.brand} style={{ padding: 20, gap: 16, borderWidth: 0 }}>
            <Row>
              <Avatar name="RK" bg="white" size={54} />
              <Stack style={{ gap: 3 }}>
                <Txt color="white" bold size={18}>
                  {name}
                </Txt>
                <Txt color="white">{skills}</Txt>
              </Stack>
            </Row>
            <Row style={{ flexWrap: 'wrap' }}>
              {['✓ ID verified|✓ सत्यापित', '4.6 rating|4.6 रेटिंग', 'Works in 3 homes|3 घरों में काम'].map((v) => (
                <Badge key={v} bg="#ffffff23" color="white" text={v} />
              ))}
            </Row>
            <QR size={158} />
            <Txt center size={13} color="white">
              Pass ID PDS-4821 · valid till Dec 2027|पास PDS-4821 · दिसंबर 2027 तक
            </Txt>
          </Card>
          <Card>
            <Item icon={Users} title="Get 1 month free|1 महीना मुफ़्त पाएँ" />
            <Progress fraction={0.66} color={c.gold} />
            <Sub>2 of 3 homes have added you as their worker|3 में से 2 घरों ने आपको जोड़ा</Sub>
          </Card>
        </Page>
      )
    default:
      return (
        <Page tab={3} right={<View />}>
          {title}
          {next(demo, 'Share on WhatsApp|WhatsApp पर भेजें')}
          <Btn kind="outline" label="Download printable PDF|PDF डाउनलोड करें" on={demo} />
          <Card>
            <Row>
              <Txt flex bold>
                padosi.in/p/rk4821
              </Txt>
              <Link on={demo} label="Copy|कॉपी" />
            </Row>
          </Card>
          <Card>
            <Toggle label="Public page is on|सार्वजनिक पेज चालू है" />
            <Sub>
              Anyone with the link sees your name, work and rating. Never your ID or phone number.|लिंक से नाम,
              काम और रेटिंग दिखती है। आईडी और फ़ोन नंबर नहीं।
            </Sub>
          </Card>
          <Card>
            <H>Change QR code|QR कोड बदलें</H>
            <Sub>Old printed passes will stop working.|पुराने प्रिंट किए पास काम नहीं करेंगे।</Sub>
            <Btn kind="outline" label="Change code|कोड बदलें" on={demo} />
          </Card>
        </Page>
      )
  }
}
