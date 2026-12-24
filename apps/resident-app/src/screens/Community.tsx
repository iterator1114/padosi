import { useSession, homeLabel, currentHome } from '../api/session'
import React, { useState, useEffect } from 'react'
import { View, Animated } from 'react-native'
import {
  House,
  Shield,
  Phone,
  Clock,
  Users,
  Camera,
  FileText,
  Wrench,
  UserPlus,
  Bell,
  Zap,
  TriangleAlert,
  Mic,
  CreditCard,
  MessageCircle,
  Heart,
  Share2,
  CircleHelp,
  Megaphone,
  Car,
  Plus,
  ChevronRight,
  Send,
  MoreHorizontal,
  Image as Picture,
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
  Space,
  Avatar,
  Chips,
  Tile,
  Hero,
  Link,
  useApp,
  c,
  s,
  Action,
  Badge,
} from '../ui'
import { screens } from '../routes'

import { LinearGradient } from 'expo-linear-gradient'
const water = 'Water tank cleaning on Sunday, 10 AM to 2 PM|रविवार सुबह 10 से 2 बजे तक पानी की टंकी की सफ़ाई'
const post =
  'Can anyone suggest a good AC mechanic? The cooling stopped this morning.|किसी अच्छे एसी मैकेनिक का नंबर है? सुबह से ठंडा नहीं कर रहा।'
export function Skeleton({ on }: { on: Action }) {
  return (
    <Stack>
      {[0, 1, 2].map((i) => (
        <Card key={i} on={on}>
          <Row>
            <Avatar name="" bg={c.soft} />
            <View style={{ width: '45%', height: 13, backgroundColor: c.soft, borderRadius: 8 }} />
          </Row>
          {[100, 80, 55].map((w) => (
            <View
              key={w}
              style={{
                height: 11,
                width: (w + '%') as `${number}%`,
                borderRadius: 10,
                backgroundColor: c.soft,
              }}
            />
          ))}
        </Card>
      ))}
    </Stack>
  )
}
function Pulse() {
  const scale = React.useRef(new Animated.Value(1)).current
  useEffect(() => {
    const a = Animated.loop(
      Animated.sequence(
        [1.17, 1].map((toValue) => Animated.timing(scale, { toValue, duration: 850, useNativeDriver: true })),
      ),
    )
    a.start()
    return () => a.stop()
  }, [])
  return (
    <Tap on="43" label="SOS" style={[s.center, s.shadow, { position: 'absolute', right: 20, bottom: 100 }]}>
      <Animated.View
        style={{
          position: 'absolute',
          height: 66,
          width: 66,
          borderRadius: 33,
          backgroundColor: '#cd272632',
          transform: [{ scale }],
        }}
      />
      <Avatar size={64} name="SOS" color="white" bg={c.red} />
    </Tap>
  )
}
function Home() {
  const { go, id, hi, t } = useApp()
  const session = useSession(),
    me = session?.me,
    home = currentHome(me)
  const status = session?.residency.status
  const count = session?.residency.requests?.length || 0
  const closed = status?.status === 'expired' || status?.status === 'rejected'
  const actions = [
    ['Ask|पूछें', Mic, '15', c.lilac, c.brand],
    ['Find help|मदद', CircleHelp, '35', c.cream, c.amber],
    ['Pay bill|बिल भरें', CreditCard, '28', c.mint, c.green],
    ['Complaint|शिकायत', FileText, '32', c.rose, c.red],
  ] as const
  const banner = (
    <Hero style={{ borderTopLeftRadius: 0, borderTopRightRadius: 0, borderRadius: 26, gap: 20 }}>
      <Row>
        <Tap on="23" long={() => go('index')}>
          <Avatar name={me ? me.name?.slice(0, 1) || '•' : 'P|प्र'} bg="#ffffff25" color="white" size={44} />
        </Tap>
        <Tap on="04" style={s.grow}>
          <Txt bold size={17} color="white">
            {me
              ? [t('Namaste|नमस्ते'), me.name].filter(Boolean).join(', ')
              : 'Good morning, Priya|सुप्रभात, प्रिया'}
          </Txt>
          <Txt color="white" size={13}>
            {me ? homeLabel(me, hi) : 'Shanti Nagar · Block C ⌄|शांति नगर · ब्लॉक C ⌄'}
          </Txt>
        </Tap>
        <Tap
          label="Notifications|सूचनाएँ"
          on={() => {
            session?.openCard(undefined)
            go('21')
          }}
        >
          <Tile icon={Bell} color="white" bg="#ffffff28" round />
          {(!me || count > 0) && (
            <View
              style={{
                position: 'absolute',
                right: 7,
                top: 7,
                width: 10,
                height: 10,
                borderRadius: 6,
                backgroundColor: c.gold,
              }}
            />
          )}
        </Tap>
      </Row>
      <Row style={{ gap: 8 }}>
        {[Zap, Clock, TriangleAlert].map((I, i) => (
          <Card
            key={i}
            style={{ flex: 1, padding: 11, gap: 6, borderRadius: 15, borderWidth: 0, minHeight: 95 }}
            on="19"
            tone={i === 2 ? c.rose : 'white'}
          >
            <I color={i === 2 ? c.red : c.brand} size={19} />
            <Sub>{['Power|बिजली', 'Water|पानी', 'Lift B|लिफ्ट B'][i]}</Sub>
            <Txt bold size={13} color={i === 2 ? c.red : c.ink}>
              {['On|चालू', 'At 6 PM|शाम 6 बजे', 'Down|बंद'][i]}
            </Txt>
          </Card>
        ))}
      </Row>
    </Hero>
  )
  return (
    <Page banner={banner} tab={0} float={<Pulse />}>
      {id === '14-loading' ? (
        <Skeleton on="14" />
      ) : (
        <>
          {me ? (
            <>
              {count > 0 && (
                <Card
                  tone={c.lilac}
                  on={() => {
                    session?.openCard(undefined)
                    go('21')
                  }}
                >
                  <Item
                    icon={Bell}
                    title={`Neighbour requests (${count})|पड़ोसियों के अनुरोध (${count})`}
                    sub="Review addresses|पते जाँचें"
                  />
                </Card>
              )}
              <Card on={home || closed ? '10' : '04'}>
                <Item
                  icon={House}
                  title={closed ? 'Review your join request|अपना अनुरोध देखें' : homeLabel(me, hi)}
                  sub={
                    closed
                      ? status.status === 'expired'
                        ? 'Join request expired|अनुरोध का समय समाप्त'
                        : 'Join request rejected|अनुरोध अस्वीकार हुआ'
                      : home?.status === 'verified'
                        ? 'Verified resident|सत्यापित निवासी'
                        : home
                          ? status?.document?.status === 'rejected'
                            ? 'Another document needed|दूसरा दस्तावेज़ चाहिए'
                            : status?.method === 'vouch'
                              ? `${status.vouches.confirmed} of ${status.vouches.needed} neighbours confirmed|${status.vouches.needed} में से ${status.vouches.confirmed} पड़ोसियों ने पुष्टि की`
                              : 'Verification in progress|सत्यापन जारी है'
                          : 'Enter your address to join|जुड़ने के लिए अपना पता डालें'
                  }
                />
              </Card>
              <Sub>Local updates, bills and services show sample data.|खबरें, बिल और सेवाएँ डेमो हैं।</Sub>
            </>
          ) : (
            <>
              {' '}
              <Card on="10" tone={c.cream} style={{ borderWidth: 0, padding: 12 }}>
                <Item
                  title="Verification in progress|सत्यापन जारी है"
                  sub="1 of 2 neighbours confirmed|2 में से 1 पड़ोसी ने पुष्टि की"
                  icon={Clock}
                  bg="white"
                  color={c.amber}
                  end={<ChevronRight size={18} />}
                />
              </Card>
            </>
          )}
          <Row style={{ gap: 4 }}>
            {actions.map(([name, I, on, bg, color]) => (
              <Tap on={on} key={on} style={[s.grow, s.center, { gap: 8 }]}>
                <Tile size={54} icon={I} bg={bg} color={color} />
                <Txt center size={12} bold>
                  {name}
                </Txt>
              </Tap>
            ))}
          </Row>
          <LinearGradient
            colors={[c.cream, c.lilac]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={{ borderRadius: 16, padding: 15 }}
          >
            <Tap on="16" style={s.row}>
              <Row style={{ gap: 0 }}>
                {['R', 'M', 'N'].map((v, i) => (
                  <View
                    key={v}
                    style={{ marginLeft: i ? -8 : 0, borderWidth: 2, borderColor: 'white', borderRadius: 20 }}
                  >
                    <Avatar name={v} size={28} bg={[c.lilac, c.cream, c.mint][i]} />
                  </View>
                ))}
              </Row>
              <Stack style={{ flex: 1, gap: 4 }}>
                <Txt bold size={14}>
                  3 neighbours thanked you this week|इस हफ़्ते 3 पड़ोसियों ने धन्यवाद दिया
                </Txt>
                <Sub>Your plumber tip helped them|प्लंबर की सलाह काम आई</Sub>
              </Stack>
              <Txt size={21}>🙏</Txt>
            </Tap>
          </LinearGradient>
          <Row>
            <H>From your RWA|आपकी RWA से</H>
            <Space />
            <Link label="See all|सभी देखें" on="17" />
          </Row>
          <Notice />
          <Row>
            <H>Colony feed|कॉलोनी की पोस्ट</H>
            <Space />
            <Link on="15" label="+ Post|+ पोस्ट" />
          </Row>
          <Post />
          <Card>
            <Item icon={Shield} title="Safety alerts|सुरक्षा अलर्ट" on="40" />
            <Line />
            <Item icon={Phone} title="Essentials|ज़रूरी नंबर" on="20" />
            <Line />
            <Item icon={Users} title="My helpers|मेरे हेल्पर" on="48" />
            <Line />
            <Item icon={UserPlus} title="Invite neighbours|पड़ोसियों को बुलाएँ" on="contacts" />
          </Card>
        </>
      )}
    </Page>
  )
}
function Notice({
  title = water,
  highlight = false,
  urgent = true,
}: {
  title?: string
  highlight?: boolean
  urgent?: boolean
}) {
  const { id } = useApp()
  return (
    <Card on="18" raised selected={highlight} style={id === '14' ? { paddingRight: 78 } : undefined}>
      <Row>
        <Badge
          text={urgent ? 'Urgent|ज़रूरी' : 'General|सामान्य'}
          bg={urgent ? c.rose : c.mint}
          color={urgent ? c.red : c.green}
        />
        <Sub>RWA · 2 hours ago|RWA · 2 घंटे पहले</Sub>
      </Row>
      <Txt bold>{title}</Txt>
      <Sub>Shanti Nagar RWA|शांति नगर RWA</Sub>
    </Card>
  )
}
export function Post() {
  const { toast } = useApp()
  const [like, set] = useState(false)
  return (
    <Card raised>
      <Item
        avatar="AK"
        title="Amit Kumar|अमित कुमार"
        sub="Block C · 20 min ago|ब्लॉक C · 20 मिनट पहले"
        end={
          <Tap on="25" label="Report|रिपोर्ट">
            <MoreHorizontal color={c.ink} />
          </Tap>
        }
      />
      <Tap on="16">
        <Txt>{post}</Txt>
      </Tap>
      <Row>
        <Tap on={() => set(!like)} style={s.row}>
          <Heart color={like ? c.red : c.muted} size={18} />
          <Sub>{like ? 'Helpful · 13|मददगार · 13' : 'Helpful · 12|मददगार · 12'}</Sub>
        </Tap>
        <Space />
        <Tap on="16" style={s.row}>
          <MessageCircle size={18} color={c.muted} />
          <Sub>4</Sub>
        </Tap>
        <Space />
        <Tap on={() => toast()} label="Share|साझा करें">
          <Share2 color={c.muted} size={18} />
        </Tap>
      </Row>
    </Card>
  )
}
export default function Community() {
  const { id, toast } = useApp(),
    [filter, set] = useState(0)
  switch (id) {
    case '14':
    case '14-loading':
      return <Home />
    case '15':
      return (
        <Page
          title
          tab={0}
          right={<Btn small label="Post|पोस्ट" on="16" />}
          footer={<Btn label="Post to colony|कॉलोनी में पोस्ट करें" on="16" />}
        >
          <Item avatar="PS" title="Priya Sharma|प्रिया शर्मा" sub="Block C · Shanti Nagar|ब्लॉक C · शांति नगर" />
          <Chips items={['Ask|पूछें', 'Update|खबर', 'Sell|बेचें', 'Lost & found|खोया पाया']} />
          <Field value={post} multi />
          <Row>
            {[Picture, Camera, Plus].map((Icon, i) => (
              <Tap on={() => toast()} key={i} label="Add photo|फ़ोटो जोड़ें">
                <Tile size={66} icon={Icon} bg={[c.lilac, c.cream, 'white'][i]} />
              </Tap>
            ))}
          </Row>
          <Card tone={c.lilac}>
            <Item
              icon={Mic}
              title="Add a voice note|आवाज़ जोड़ें"
              sub="Up to 60 seconds|60 सेकंड तक"
              on={() => toast()}
            />
          </Card>
          <Tick label="Show only to verified neighbours|सिर्फ़ सत्यापित पड़ोसियों को दिखाएँ" />
        </Page>
      )
    case '16':
      return (
        <Page
          title
          tab={0}
          right={<Link label="•••" on="25" />}
          footer={
            <Row>
              <View style={s.grow}>
                <Field placeholder="Add a comment|टिप्पणी लिखें" />
              </View>
              <Tap on={() => toast()} label="Send|भेजें">
                <Tile icon={Send} />
              </Tap>
            </Row>
          }
        >
          <Post />
          <H>4 comments|4 टिप्पणियाँ</H>
          {[
            ['PS', 'Priya Sharma|प्रिया शर्मा', 'Ramesh fixed ours last week.|रमेश ने पिछले हफ़्ते हमारा ठीक किया।'],
            ['NJ', 'Neha Joshi|नेहा जोशी', 'I recommend him too!|मैं भी उनकी सलाह दूँगी।'],
            ['AV', 'Anita Verma|अनीता वर्मा', 'He is available this evening.|आज शाम वे खाली हैं।'],
            ['AK', 'Amit Kumar|अमित कुमार', 'Thanks everyone!|सभी को धन्यवाद!'],
          ].map(([a, b, d], i) => (
            <Card key={a}>
              <Item avatar={a} title={b} sub={d} />
              {i === 0 && <Btn label="View worker|कारीगर देखें" on="37" kind="outline" />}
            </Card>
          ))}
        </Page>
      )
    case '17':
    case '17-refresh':
    case '17-new':
      return (
        <Page title={screens['17']} tab={1} hideBack right={<Link label="↻" on="17-refresh" />}>
          {id === '17-refresh' && <Link label="Checking for updates…|नए नोटिस देख रहे हैं…" on="17-new" />}
          <Chips items={['All|सभी', 'Urgent|ज़रूरी', 'Events|कार्यक्रम', 'Maintenance|रखरखाव']} change={set} />
          {id === '17-new' && (
            <Notice highlight title="Power repairs, 10 pm – midnight|बिजली मरम्मत, रात 10 से 12" />
          )}
          {filter !== 2 && <Notice />}
          {[0, 2].includes(filter) && (
            <Notice title="Sunday yoga at Central Park, 7 AM|रविवार सुबह 7 बजे पार्क में योग" urgent={false} />
          )}
          {[0, 3].includes(filter) && (
            <Notice title="Pay maintenance by 10 December|10 दिसंबर तक रखरखाव बिल भरें" urgent={false} />
          )}
        </Page>
      )
    case '18':
      return (
        <Page
          title
          tab={1}
          footer={
            <>
              <Btn label="Got it|समझ गया" on="17" />
              <Btn label="Share on WhatsApp|WhatsApp पर भेजें" on={() => toast()} kind="link" />
            </>
          }
        >
          <Row>
            <Badge text="Urgent|ज़रूरी" bg={c.rose} color={c.red} />
            <Sub>📌 Pinned|📌 पिन किया</Sub>
          </Row>
          <Txt bold size={22}>
            {water}
          </Txt>
          <Item
            icon={House}
            title="Shanti Nagar RWA|शांति नगर RWA"
            sub="Posted by Secretary · 2 Dec, 9:30 AM|सचिव · 2 दिसंबर, सुबह 9:30"
          />
          <Line />
          <Txt>
            The overhead water tanks of all blocks will be cleaned this Sunday between 10 AM and 2 PM.|इस
            रविवार सुबह 10 से दोपहर 2 बजे तक सभी ब्लॉक की टंकियों की सफ़ाई होगी।
          </Txt>
          <Txt>
            There will be no water supply during this time. Please store enough water on Saturday night.|इस
            दौरान पानी नहीं आएगा। शनिवार रात ही पर्याप्त पानी भर लें।
          </Txt>
          <Card>
            <Item
              icon={FileText}
              bg={c.rose}
              color={c.red}
              title="Cleaning schedule.pdf"
              sub="PDF · 240 KB"
              on={() => toast()}
            />
          </Card>
          <Progress fraction={0.64} />
          <Sub>64% of colony has read this|64% निवासियों ने पढ़ा</Sub>
        </Page>
      )
    case '19':
      return (
        <Page
          title
          tab={0}
          right={<Sub>10 min ago|10 मिनट पहले</Sub>}
          footer={<Btn label="Report a problem|समस्या दर्ज करें" on="33" />}
        >
          {[TriangleAlert, Zap, Clock, Shield].map((Icon, i) => (
            <Card raised key={i}>
              <Item
                icon={Icon}
                title={['Lift B|लिफ्ट B', 'Power|बिजली', 'Water|पानी', 'Gas|गैस'][i]}
                sub={
                  [
                    'Not working since 9 AM · mechanic by 4 PM|सुबह 9 से बंद · मैकेनिक 4 बजे आएगा',
                    'On since 6:10 AM|सुबह 6:10 से चालू',
                    'Next supply at 6 PM|अगली सप्लाई शाम 6 बजे',
                    'Normal|सामान्य',
                  ][i]
                }
                bg={[c.rose, c.mint, c.cream, c.mint][i]}
                color={[c.red, c.green, c.amber, c.green][i]}
                end={
                  <Badge
                    text={['Down|बंद', 'OK|चालू', '6 PM|शाम 6', 'OK|चालू'][i]}
                    bg={[c.rose, c.mint, c.cream, c.mint][i]}
                    color={[c.red, c.green, c.amber, c.green][i]}
                  />
                }
              />
              {i === 0 && (
                <Row>
                  <Btn small label="Same problem · 8|वही समस्या · 8" on="34" />
                  <Btn small kind="outline" label="It’s fixed|ठीक हुआ" on={() => toast()} />
                </Row>
              )}
            </Card>
          ))}
          <Card>
            <H>Daily timings|रोज़ का समय</H>
            <Item title="Water supply|पानी" sub="6–8 AM, 6–8 PM|सुबह और शाम 6–8" />
          </Card>
        </Page>
      )
    case '20':
      return (
        <Page title tab={0}>
          <Card tone={c.red} on="43">
            <Row>
              <Txt flex color="white" bold size={19}>
                Emergency help|आपातकालीन मदद
              </Txt>
              <Tile icon={Phone} color={c.red} bg="white" />
            </Row>
          </Card>
          <H>Colony contacts|कॉलोनी के नंबर</H>
          {[
            'Main gate|मुख्य गेट',
            'RWA office|RWA कार्यालय',
            'Electrician|इलेक्ट्रीशियन',
            'Water supply|पानी सप्लाई',
            'Security supervisor|सुरक्षा अधिकारी',
          ].map((v, i) => (
            <Card key={v}>
              <Item
                title={v}
                sub={i ? 'Shanti Nagar|शांति नगर' : 'Available 24 hours|24 घंटे'}
                on={() => toast()}
                end={<Tile icon={Phone} round />}
              />
            </Card>
          ))}
          <Link label="Emergency contacts|आपातकालीन संपर्क" on="45" />
        </Page>
      )
    default:
      return (
        <Page title tab={0}>
          <Chips items={['All|सभी', 'Unread|अपठित', 'Alerts|अलर्ट']} change={set} />
          {(
            [
              ['54', Car, 'Your car is blocking the gate|आपकी कार गेट पर है'],
              ['42', Shield, 'Safety alert near Gate 2|गेट 2 पर सुरक्षा अलर्ट'],
              ['34', Wrench, 'RWA marked complaint #214 fixed|शिकायत #214 ठीक हुई'],
              ['18', Megaphone, water],
              ['28-new', CreditCard, 'New water bill|पानी का नया बिल'],
              ['16', MessageCircle, 'Neha replied to your post|नेहा ने जवाब दिया'],
            ] as const
          )
            .filter((_, i) => filter === 0 || i < (filter === 1 ? 3 : 2))
            .map(([on, icon, title], i) => (
              <Card key={on} selected={i === 0}>
                <Item icon={icon} title={title} sub={i ? 'Today|आज' : '2 min ago|2 मिनट पहले'} on={on} />
              </Card>
            ))}
        </Page>
      )
  }
}
