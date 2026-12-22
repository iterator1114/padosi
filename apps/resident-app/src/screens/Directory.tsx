import { useState } from 'react'
import { View } from 'react-native'
import {
  House,
  Shield,
  Phone,
  Clock,
  Wrench,
  Zap,
  Mic,
  Search,
  Car,
  Star,
  PhoneOff,
  MicOff,
  Briefcase,
  Flame,
  Activity,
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
  Space,
  Avatar,
  Chips,
  Note,
  Tile,
  Link,
  useApp,
  c,
  s,
  Badge,
  Sheet,
} from '../ui'
import { screens } from '../routes'

import { Skeleton } from './Community'
const ramesh = 'Ramesh Kumar|रमेश कुमार'
export function Stars({ rating = 5, change }: { rating?: number; change?: (i: number) => void }) {
  return (
    <Row style={{ gap: 4 }}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Tap key={i} label={i + ' stars|' + i + ' सितारे'} on={change ? () => change(i) : undefined}>
          <Star
            size={change ? 34 : 16}
            fill={i <= rating ? c.gold : c.soft}
            color={i <= rating ? c.gold : c.soft}
          />
        </Tap>
      ))}
    </Row>
  )
}
function Profile() {
  return (
    <Page
      title={screens['37']}
      tab={2}
      footer={
        <Row>
          <Btn label="Write review|समीक्षा लिखें" on="39" kind="outline" style={s.grow} />
          <Btn label="Call Ramesh|कॉल करें" on="38" style={s.grow} />
        </Row>
      }
    >
      <Card raised style={s.center}>
        <Avatar size={78} name="RK" />
        <H>{ramesh}</H>
        <Sub>Electrician · AC repair · 5+ yrs|इलेक्ट्रीशियन · एसी · 5+ साल</Sub>
        <Row>
          <Badge text="✓ ID verified|✓ सत्यापित" bg={c.mint} color={c.green} />
          <Badge text="★ 4.8" bg={c.cream} color={c.amber} />
        </Row>
        <Line />
        <Row>
          {['32|32', '4.8|4.8', '3|3'].map((n, i) => (
            <Stack key={i} style={[s.grow, s.center, { gap: 3 }]}>
              <H>{n}</H>
              <Sub>{['Recommend|सिफ़ारिश', 'Rating|रेटिंग', 'Homes|घर'][i]}</Sub>
            </Stack>
          ))}
        </Row>
      </Card>
      <Card>
        <H>About|परिचय</H>
        <Txt>
          Wiring, fans and AC repairs across Dwarka. Available Monday to Saturday.|द्वारका में वायरिंग, पंखे और एसी
          ठीक करता हूँ। सोमवार से शनिवार तक उपलब्ध।
        </Txt>
        <Item icon={Clock} title="Available today|आज उपलब्ध" sub="9 AM – 7 PM|सुबह 9 – शाम 7" />
      </Card>
      <Card>
        <H>Rates|रेट</H>
        <Item title="Visit charge|विज़िट" end={<Txt>₹100</Txt>} />
        <Line />
        <Item title="AC service|एसी सर्विस" end={<Txt>₹450</Txt>} />
      </Card>
      <Card>
        <H>Reviews|समीक्षाएँ</H>
        <Stars />
        <Txt>Fixed our wiring in an hour!|एक घंटे में वायरिंग ठीक कर दी!</Txt>
        <Sub>Sharma ji · Block C|शर्मा जी · ब्लॉक C</Sub>
      </Card>
    </Page>
  )
}
export default function Directory() {
  const { id, back, toast } = useApp(),
    [rating, set] = useState(5),
    [mute, toggle] = useState(false),
    [search, find] = useState(''),
    [filter, sort] = useState(0)
  if (id === '35')
    return (
      <Page title tab={2} hideBack>
        <Field placeholder="Search for a service|सेवा खोजें" change={find} />
        <H>What do you need?|आपको क्या चाहिए?</H>
        <Row style={{ flexWrap: 'wrap', gap: 10 }}>
          {(
            [
              ['Electrician|इलेक्ट्रीशियन', Zap],
              ['Plumber|प्लंबर', Wrench],
              ['House help|घरेलू मदद', House],
              ['AC repair|एसी मरम्मत', Activity],
              ['Cook|रसोइया', Flame],
              ['Driver|ड्राइवर', Car],
              ['Painter|पेंटर', Picture],
              ['Carpenter|बढ़ई', Briefcase],
              ['Car wash|कार सफ़ाई', Car],
            ] as const
          ).map(([title, Icon], i) =>
            title.toLowerCase().includes(search.toLowerCase()) ? (
              <Card
                key={title}
                on={i > 5 ? '36-empty' : i ? '36-loading' : '36'}
                style={[s.center, { width: '30.8%', paddingHorizontal: 3, gap: 8, minHeight: 108 }]}
              >
                <Tile icon={Icon} bg={[c.cream, c.lilac, c.mint][i % 3]} />
                <Txt bold center size={12}>
                  {title}
                </Txt>
              </Card>
            ) : null,
          )}
        </Row>
        <H>Recently called|हाल की कॉल</H>
        <Card>
          <Item
            avatar="RK"
            title={ramesh}
            sub="Electrician · ★ 4.8|इलेक्ट्रीशियन · ★ 4.8"
            on="37"
            end={<Link label="Call|कॉल" on="38" />}
          />
        </Card>
        <Btn kind="outline" label="My helpers|मेरे हेल्पर" on="48" />
      </Page>
    )
  if (id.startsWith('36'))
    return (
      <Page title={screens['36']} tab={2}>
        <Chips items={['Verified|सत्यापित', 'Top rated|टॉप रेटिंग', 'Available|उपलब्ध']} change={sort} />
        {id === '36-loading' ? (
          <Skeleton on="36" />
        ) : id === '36-empty' ? (
          <>
            <Space />
            <Stack style={s.center}>
              <Tile icon={Search} size={80} round />
              <H>No workers available right now|अभी कोई कारीगर उपलब्ध नहीं</H>
              <Sub center>Try another service or ask your neighbours.|दूसरी सेवा चुनें या पड़ोसियों से पूछें।</Sub>
              <Btn label="Ask neighbours|पड़ोसियों से पूछें" on="15" kind="link" />
            </Stack>
            <Space />
          </>
        ) : (
          ['RK', 'SR', 'AK', 'VM'].slice(0, 4 - filter).map((a, i) => (
            <Card key={a} raised>
              <Item
                avatar={a}
                on="37"
                title={[ramesh, 'Suresh Rana|सुरेश राणा', 'Anil Kumar|अनिल कुमार', 'Vijay Mehta|विजय मेहता'][i]}
                sub="✓ ID verified · 5+ yrs|✓ सत्यापित · 5+ साल"
              />
              <Row>
                <Badge text={['★ 4.8', '★ 4.7', '★ 4.6', '★ 4.4'][i]} bg={c.cream} color={c.amber} />
                <Sub>32 recommendations|32 सिफ़ारिशें</Sub>
              </Row>
              <Line />
              <Row>
                <Sub>Visit ₹100|विज़िट ₹100</Sub>
                <Space />
                <Btn small label="Call|कॉल" icon={Phone} on="38" />
              </Row>
            </Card>
          ))
        )}
      </Page>
    )
  if (id === '37') return <Profile />
  if (id === '38')
    return (
      <Sheet background={<Profile />}>
        <Stack style={s.center}>
          <Tile icon={Phone} round size={68} />
          <H>Call Ramesh Kumar?|रमेश कुमार को कॉल करें?</H>
          <Sub center>
            Your phone number stays private. Calls go through Padosi.|आपका नंबर निजी रहेगा। कॉल पड़ोसी से जुड़ेगी।
          </Sub>
        </Stack>
        <Note
          icon={Shield}
          text="No real call will be placed in this preview.|यह डेमो किसी को कॉल नहीं करेगा।"
        />
        <Btn label="Call now|अभी कॉल करें" on="38b" />
        <Btn label="Cancel|रद्द करें" on={back} kind="link" />
      </Sheet>
    )
  if (id === '38b')
    return (
      <Page bg={c.purple} style={s.center}>
        <Space />
        <View style={[s.center, { borderRadius: 128, backgroundColor: '#ffffff10', padding: 28 }]}>
          <View style={{ padding: 25, borderRadius: 98, backgroundColor: '#ffffff19' }}>
            <Avatar name="RK" size={98} bg="white" />
          </View>
        </View>
        <Txt color="white" bold size={24}>
          {ramesh}
        </Txt>
        <Txt color="white">Connecting… · Demo|कॉल लग रही है… · डेमो</Txt>
        <Space />
        <Row style={{ gap: 42 }}>
          {[mute ? MicOff : Mic, PhoneOff].map((Icon, i) => (
            <Tap key={i} style={s.center} on={i ? '39' : () => toggle(!mute)}>
              <Tile icon={Icon} size={62} bg={i ? c.red : '#ffffff29'} color="white" round />
              <Txt color="white">{i ? 'End call|कॉल काटें' : mute ? 'Unmute|अनम्यूट' : 'Mute|म्यूट'}</Txt>
            </Tap>
          ))}
        </Row>
      </Page>
    )
  return (
    <Page title tab={2} footer={<Btn on="37" label="Submit review|समीक्षा भेजें" />}>
      <Item title={ramesh} avatar="RK" sub="Electrician|इलेक्ट्रीशियन" />
      <Card style={s.center}>
        <H>How was the work?|काम कैसा था?</H>
        <Stars rating={rating} change={set} />
      </Card>
      <Chips multi items={['On time|समय पर', 'Fair price|सही दाम', 'Good work|अच्छा काम', 'Polite|विनम्र']} />
      <Field
        value="Fixed our wiring in an hour!|एक घंटे में वायरिंग ठीक कर दी!"
        label="Your review|आपकी समीक्षा"
        multi
      />
      <Btn label="Record voice review|बोलकर समीक्षा दें" kind="outline" icon={Mic} on={() => toast()} />
      <Tick label="Recommend to my neighbours|पड़ोसियों को सुझाएँ" />
    </Page>
  )
}
