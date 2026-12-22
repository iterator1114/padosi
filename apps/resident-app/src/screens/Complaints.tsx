import { useState, useEffect } from 'react'
import { Clock, CheckCircle2, Camera, Wrench, MapPin, Zap, TriangleAlert, Plus } from 'lucide-react-native'
import {
  Page,
  Tap,
  H,
  Sub,
  Card,
  Btn,
  Item,
  Row,
  Field,
  Space,
  Chips,
  Tile,
  useApp,
  c,
  s,
  Badge,
  Seg,
  Toggle,
} from '../ui'

const problem = 'No water in Block C since morning|सुबह से ब्लॉक C में पानी नहीं है'
const types = [
  'Water|पानी',
  'Lift|लिफ्ट',
  'Electricity|बिजली',
  'Garbage|कचरा',
  'Parking|पार्किंग',
  'Security|सुरक्षा',
]
export default function Complaints() {
  const { id, toast } = useApp(),
    [tab, change] = useState(1),
    [filter, set] = useState(-1),
    [support, vote] = useState(false),
    [step, advance] = useState(1)
  useEffect(() => {
    if (id === '34' && step < 4) {
      const timer = setTimeout(() => advance(step + 1), 260)
      return () => clearTimeout(timer)
    }
  }, [step])
  if (id === '32')
    return (
      <Page title tab={0} footer={<Btn label="+ Raise a complaint|+ शिकायत दर्ज करें" on="33" />}>
        <Seg items={['Mine|मेरी', 'Colony|कॉलोनी']} active={tab} change={change} />
        <Chips
          items={['Open|खुली', 'In progress|जारी', 'Resolved|हल हुई']}
          active={filter}
          change={(i) => set(filter === i ? -1 : i)}
        />
        {[Wrench, TriangleAlert, Zap].map((Icon, i) =>
          (filter === -1 || filter === i) && (tab || i === 0) ? (
            <Card key={i} on="34" raised>
              <Item
                icon={Icon}
                title={
                  [
                    problem,
                    'Lift B makes a loud noise|लिफ्ट B में तेज़ आवाज़',
                    'Street light near park not working|पार्क की बत्ती बंद',
                  ][i]
                }
                sub={
                  [
                    'Water · Block C · 2 hours ago|पानी · ब्लॉक C · 2 घंटे पहले',
                    'Lift · Tower B · 1 day ago|लिफ्ट · टावर B · कल',
                    'Electricity · Park · 4 days ago|बिजली · पार्क · 4 दिन पहले',
                  ][i]
                }
                bg={[c.lilac, c.cream, c.mint][i]}
              />
              <Row>
                <Badge
                  text={['Open|खुली', 'In progress|जारी', 'Resolved|हल हुई'][i]}
                  bg={[c.rose, c.cream, c.mint][i]}
                  color={[c.red, c.amber, c.green][i]}
                />
                <Space />
                <Sub>{['▲ 23', '▲ 14', '▲ 8'][i]}</Sub>
              </Row>
            </Card>
          ) : null,
        )}
        {tab === 0 && filter > 0 && <Sub>No matching complaints|कोई शिकायत नहीं</Sub>}
      </Page>
    )
  if (id === '33')
    return (
      <Page title tab={0} footer={<Btn label="Submit complaint|शिकायत भेजें" on="34" />}>
        <Sub>What is the problem?|क्या समस्या है?</Sub>
        <Chips items={types} />
        <Field
          label="Describe it|विवरण"
          multi
          value="No water in our block since 6 am. The taps are completely dry.|सुबह 6 बजे से हमारे ब्लॉक में पानी नहीं आ रहा है।"
        />
        <Sub>Photos (optional)|फ़ोटो (वैकल्पिक)</Sub>
        <Row>
          {[Camera, Camera, Plus].map((Icon, i) => (
            <Tap on={() => toast()} label="Photo|फ़ोटो" key={i}>
              <Tile icon={Icon} size={65} bg={i === 2 ? 'white' : c.soft} />
            </Tap>
          ))}
        </Row>
        <Card>
          <Item
            icon={MapPin}
            title="Block C, near Gate 2|ब्लॉक C, गेट 2 के पास"
            on={() => toast()}
            end={<Sub>Change|बदलें</Sub>}
          />
        </Card>
        <Toggle label="Let neighbours see and support|पड़ोसी देख और समर्थन कर सकें" />
      </Page>
    )
  return (
    <Page
      title
      tab={0}
      footer={
        <Row>
          <Btn style={s.grow} label="Still a problem|अभी भी समस्या है" kind="outline" on="33" />
          <Btn style={s.grow} label="Yes, it’s fixed|हाँ, ठीक है" on="32" />
        </Row>
      }
    >
      <Card raised>
        <Badge text="Waiting for your confirmation|आपकी पुष्टि का इंतज़ार" bg={c.cream} color={c.amber} />
        <H>{problem}</H>
        <Sub>Raised by you · Today, 8:15 am|आपने दर्ज की · आज सुबह 8:15</Sub>
        <Row>
          <Btn
            small
            label={support ? '▲ Me too · 24|▲ मैं भी · 24' : '▲ Me too · 23|▲ मैं भी · 23'}
            on={() => vote(!support)}
            kind="outline"
          />
          <Sub>23 neighbours affected|23 पड़ोसी प्रभावित</Sub>
        </Row>
      </Card>
      <Card raised>
        <H>Progress|प्रगति</H>
        {[
          'Raised|दर्ज हुई',
          'Seen by RWA|RWA ने देखा',
          'Plumber visited|प्लंबर आया',
          'Marked fixed by RWA|RWA ने ठीक बताया',
        ]
          .slice(0, step)
          .map((v, i) => (
            <Item
              title={v}
              key={i}
              sub={
                [
                  'Today, 8:15 am|आज 8:15',
                  '8:35 am · RWA secretary|8:35 · सचिव',
                  '11:00 am · Valve repaired|11:00 · वाल्व ठीक किया',
                  'Waiting for your confirmation|आपकी पुष्टि का इंतज़ार',
                ][i]
              }
              icon={i === 3 ? Clock : CheckCircle2}
              bg={i === 3 ? c.lilac : c.mint}
              color={i === 3 ? c.brand : c.green}
            />
          ))}
      </Card>
    </Page>
  )
}
