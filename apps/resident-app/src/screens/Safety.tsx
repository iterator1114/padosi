import { useState } from 'react'
import { View } from 'react-native'
import {
  Shield,
  Phone,
  Users,
  Camera,
  MapPin,
  Zap,
  TriangleAlert,
  Mic,
  Search,
  Car,
  Flame,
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
  Row,
  Line,
  Field,
  Space,
  Chips,
  Note,
  Tile,
  useApp,
  c,
  s,
  Badge,
  Toggle,
} from '../ui'
import { screens } from '../routes'

const suspicious = 'Suspicious person near Gate 2|गेट 2 के पास संदिग्ध व्यक्ति'
const demo = 'Demo only · No alert or call will be sent|सिर्फ़ डेमो · कोई अलर्ट या कॉल नहीं जाएगी'
export default function Safety() {
  const { id, toast } = useApp(),
    [category, select] = useState(3),
    [filter, set] = useState(0)
  const offline = id.endsWith('offline')
  if (id === '40')
    return (
      <Page title tab={0} footer={<Btn label="Report an alert|अलर्ट दर्ज करें" on="41" />}>
        <Card tone={c.rose}>
          <Item
            on="43"
            icon={Shield}
            bg={c.red}
            color="white"
            title="Emergency? Use SOS|आपात स्थिति? SOS दबाएँ"
            sub="Alert neighbours and security|पड़ोसी और सुरक्षा को बताएँ"
          />
        </Card>
        <Chips items={['All|सभी', 'Urgent|ज़रूरी', 'Nearby|पास में', 'Mine|मेरे']} change={set} />
        {[
          suspicious,
          'Car blocking the entrance|प्रवेश द्वार पर कार',
          'Power cut near Block A|ब्लॉक A में बिजली बंद',
        ].map((v, i) =>
          filter === 0 || filter - 1 === i ? (
            <Card raised key={v}>
              <Item
                title={v}
                sub={
                  [
                    'Gate 2 · 5 min ago|गेट 2 · 5 मिनट पहले',
                    'Tower B · 12 min ago|टावर B · 12 मिनट पहले',
                    'Block A · 4 pm|ब्लॉक A · शाम 4',
                  ][i]
                }
                icon={[TriangleAlert, Car, Zap][i]}
                color={i ? c.amber : c.red}
                bg={i ? c.cream : c.rose}
                on={i === 1 ? '54' : '42'}
              />
              <Row>
                <Badge text="Guard notified|गार्ड को सूचना" bg={c.mint} color={c.green} />
                <Sub>8 responses|8 जवाब</Sub>
              </Row>
            </Card>
          ) : null,
        )}
      </Page>
    )
  if (id === '41')
    return (
      <Page title tab={0} footer={<Btn kind="danger" label="Post alert|अलर्ट भेजें" on="42" />}>
        <Sub>What happened?|क्या हुआ?</Sub>
        <Row style={{ flexWrap: 'wrap' }}>
          {[Zap, Flame, Car, TriangleAlert, Search].map((Icon, i) => (
            <Card
              key={i}
              on={() => select(i)}
              style={[s.center, { width: '47%', borderColor: i === category ? c.red : c.line }]}
              tone={category === i ? c.rose : 'white'}
            >
              <Icon size={21} color={category === i ? c.red : c.muted} />
              <Txt size={13}>
                {
                  [
                    'Power cut|बिजली गुल',
                    'Fire|आग',
                    'Accident|दुर्घटना',
                    'Suspicious|संदिग्ध',
                    'Lost / missing|लापता',
                  ][i]
                }
              </Txt>
            </Card>
          ))}
        </Row>
        <Field label="Describe it|विवरण दें" multi value={suspicious} />
        <Row>
          <Btn kind="outline" small icon={Mic} label="Voice|आवाज़" on={() => toast()} />
          <Btn kind="outline" small icon={Camera} label="Photo|फ़ोटो" on={() => toast()} />
        </Row>
        <Item title="Block C, near Gate 2|ब्लॉक C, गेट 2" icon={MapPin} on="location" />
        <Sub>{demo}</Sub>
      </Page>
    )
  if (id === '42')
    return (
      <Page title tab={0}>
        <Card tone={c.rose}>
          <Row>
            <Badge text="Urgent|ज़रूरी" color={c.red} bg="white" />
            <Badge text="Guard notified|गार्ड को सूचना" bg={c.mint} color={c.green} />
          </Row>
          <H>{suspicious}</H>
          <Sub>Reported by a neighbour · 5 min ago|एक पड़ोसी · 5 मिनट पहले</Sub>
        </Card>
        <Txt>
          A person has been looking into parked cars near Gate 2 in Block C.|ब्लॉक C के गेट 2 के पास एक व्यक्ति खड़ी
          गाड़ियों के अंदर देख रहा है।
        </Txt>
        <Item title="Gate 2 · Block C|गेट 2 · ब्लॉक C" icon={MapPin} />
        <Card>
          <H>Did you see this too?|क्या आपने भी देखा?</H>
          <Row>
            <Btn kind="outline" label="Not sure|पता नहीं" on="40" style={s.grow} />
            <Btn label="I saw it too|मैंने भी देखा" on={() => toast()} style={s.grow} />
          </Row>
        </Card>
        <Card>
          <Item
            icon={Shield}
            title="Security team · 3:17 pm|सुरक्षा टीम · 3:17"
            sub="The guard is checking the area.|गार्ड इलाके की जाँच कर रहे हैं।"
          />
        </Card>
      </Page>
    )
  if (id === '45')
    return (
      <Page title tab={4} footer={<Btn label="Save|सेव करें" on="23" />}>
        <Sub>These people will receive your location when you use SOS.|SOS दबाने पर इन्हें आपकी लोकेशन मिलेगी।</Sub>
        {['Papa|पापा', 'Neha|नेहा'].map((name, i) => (
          <Card key={i}>
            <Item
              avatar={i ? 'N' : 'P'}
              title={name}
              sub={i ? '•••• 4510' : '•••• 3821'}
              on={() => toast(demo)}
              end={<Phone size={19} color={c.muted} />}
            />
          </Card>
        ))}
        <Btn kind="outline" on={() => toast()} label="+ Add contact|+ संपर्क जोड़ें" />
        <Card>
          <Toggle label="Share nearby location|लोकेशन साझा करें" />
          <Sub>Only during an active SOS.|केवल SOS के दौरान।</Sub>
          <Line />
          <Toggle label="Notify colony security|कॉलोनी सुरक्षा को बताएँ" />
        </Card>
      </Page>
    )
  if (id.startsWith('43'))
    return (
      <Page title={screens['43']} style={{ gap: 14 }}>
        <Note
          text={offline ? 'You’re offline · SMS preview only|ऑफ़लाइन · SMS का डेमो' : demo}
          bg={c.cream}
          color={c.amber}
        />
        <Tap
          on={offline ? '44-offline' : '44'}
          label="SOS"
          style={[
            s.center,
            { alignSelf: 'center', height: 182, width: 182, backgroundColor: c.rose, borderRadius: 100 },
          ]}
        >
          <View style={{ padding: 16, borderRadius: 85, backgroundColor: '#f3bcbb' }}>
            <View style={[s.center, { height: 112, width: 112, borderRadius: 60, backgroundColor: c.red }]}>
              <Txt color="white" size={26} bold>
                SOS
              </Txt>
              <Txt size={13} color="white">
                Tap · Demo|टैप · डेमो
              </Txt>
            </View>
          </View>
        </Tap>
        <Sub center>Tap to preview an emergency alert|डेमो अलर्ट के लिए टैप करें</Sub>
        <Card>
          <H>Who will be notified?|किसे सूचना मिलेगी?</H>
          <Item avatar="P" title="Papa|पापा" sub="Emergency contact|आपातकालीन संपर्क" on="45" />
          <Item icon={Shield} title="Colony security|कॉलोनी सुरक्षा" sub="Main gate|मुख्य द्वार" />
          <Item
            icon={Users}
            title="Nearby neighbours|आसपास के पड़ोसी"
            sub="Verified residents only|केवल सत्यापित निवासी"
          />
        </Card>
        <Row>
          <Btn style={s.grow} icon={Phone} kind="outline" label="Call 112|112 कॉल" on={() => toast(demo)} />
          <Btn style={s.grow} kind="outline" label="Medical|चिकित्सा" on={() => toast(demo)} />
        </Row>
        <Btn kind="link" label="Manage contacts|संपर्क देखें" on="45" />
      </Page>
    )
  return (
    <Page bg={c.red} style={s.center}>
      <Note text={demo} bg="white" color={c.red} />
      {offline && <Txt color="white">Offline · SMS preview|ऑफ़लाइन · SMS डेमो</Txt>}
      <Tile icon={Shield} bg="white" color={c.red} round size={90} />
      <Txt bold color="white" size={25}>
        SOS sent|SOS भेजा गया
      </Txt>
      <Txt color="white" center>
        Help is on the way · Demo|मदद आ रही है · डेमो
      </Txt>
      <Card style={{ width: '100%' }}>
        <Item
          icon={MapPin}
          title="Sharing location|लोकेशन साझा"
          sub="Block C · Shanti Nagar|ब्लॉक C · शांति नगर"
        />
      </Card>
      <Card style={{ width: '100%' }}>
        <H>Responding|जवाब दे रहे हैं</H>
        {['Gate security|गेट सुरक्षा', 'Papa|पापा', 'Anita · Neighbour|अनीता · पड़ोसी'].map((x, i) => (
          <Item
            key={x}
            title={x}
            avatar={['G', 'P', 'A'][i]}
            sub={i ? 'Notified|सूचना गई' : 'On the way|रास्ते में'}
          />
        ))}
      </Card>
      <Space />
      <Btn style={{ width: '100%' }} kind="white" label="I’m safe — stop SOS|मैं सुरक्षित हूँ, SOS रोकें" on="14" />
      <Tap on={() => toast(demo)}>
        <Txt color="white" bold>
          Call 112|112 कॉल
        </Txt>
      </Tap>
    </Page>
  )
}
