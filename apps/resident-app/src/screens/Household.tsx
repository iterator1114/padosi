import { useState } from 'react'
import { View } from 'react-native'
import { Shield, Phone, Users, Camera } from 'lucide-react-native'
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
  Field,
  Chips,
  Note,
  Tile,
  Link,
  useApp,
  c,
  s,
  Badge,
  Seg,
  Toggle,
} from '../ui'

import { QR } from './Account'
const people = [
  'Sunita · Cook|सुनीता · रसोइया',
  'Meena · House help|मीना · घरेलू मदद',
  'Raju · Car wash|राजू · कार सफ़ाई',
]
function Attendance({ i }: { i: number }) {
  const [active, set] = useState([0, 2, 1][i])
  return (
    <Card>
      <Item avatar={['S', 'M', 'R'][i]} title={people[i]} />
      <Row style={{ gap: 3, borderRadius: 10, backgroundColor: c.soft, padding: 4 }}>
        {['Present|हाज़िर', 'Late|देर', 'Absent|गैरहाज़िर'].map((x, j) => (
          <Tap
            key={x}
            on={() => set(j)}
            style={[
              s.grow,
              s.center,
              {
                minHeight: 41,
                borderRadius: 9,
                backgroundColor: active === j ? [c.green, c.gold, c.red][j] : 'transparent',
              },
            ]}
          >
            <Txt size={13} bold color={active === j && j !== 1 ? 'white' : c.ink}>
              {x}
            </Txt>
          </Tap>
        ))}
      </Row>
    </Card>
  )
}
function Plate({ other = false }) {
  return (
    <Row
      style={{
        backgroundColor: 'white',
        alignSelf: 'flex-start',
        borderColor: c.ink,
        borderWidth: 1.5,
        borderRadius: 6,
        paddingRight: 9,
        overflow: 'hidden',
      }}
    >
      <View style={{ backgroundColor: c.brand, padding: 7 }}>
        <Txt size={11} color="white" bold>
          IND
        </Txt>
      </View>
      <Txt bold>{other ? 'RJ 14 SB 1180' : 'RJ 14 CA 4521'}</Txt>
    </Row>
  )
}
export default function Household() {
  const { id, toast } = useApp(),
    [pay, set] = useState(0),
    demo = () => toast()
  if (id === '48')
    return (
      <Page title tab={4} footer={<Btn label="+ Add helper|+ हेल्पर जोड़ें" on="49" />}>
        <Card tone={c.brand}>
          <Row>
            <Stack style={s.grow}>
              <Txt color="white" size={13}>
                Today · Thu, 4 Dec|आज · गुरुवार, 4 दिसंबर
              </Txt>
              <Txt color="white" bold>
                2 of 3 helpers came|3 में से 2 आए
              </Txt>
            </Stack>
            <Btn kind="white" small label="Mark attendance|हाज़िरी लें" on="50" />
          </Row>
        </Card>
        {people.map((v, i) => (
          <Card key={v} raised>
            <Item
              avatar={['S', 'M', 'R'][i]}
              title={v}
              sub={
                [
                  'Daily · 7:30 am · ₹6,000/month|रोज़ 7:30 · ₹6,000 माह',
                  'Daily · 9:00 am · ₹4,000/month|रोज़ 9:00 · ₹4,000 माह',
                  'Daily · 6:30 am · ₹800/month|रोज़ 6:30 · ₹800 माह',
                ][i]
              }
              on="51"
              end={
                <Tap on={demo} label="Call|कॉल">
                  <Tile icon={Phone} round />
                </Tap>
              }
            />
            <Badge
              text={['Came 7:35|7:35 पर आईं', 'Absent|गैरहाज़िर', 'Came 6:42|6:42 पर आए'][i]}
              bg={i === 1 ? c.rose : c.mint}
              color={i === 1 ? c.red : c.green}
            />
          </Card>
        ))}
        <Item title="Family members|परिवार के सदस्य" icon={Users} on="13" />
      </Page>
    )
  if (id === '49')
    return (
      <Page title tab={4} footer={<Btn label="Add & send SMS|जोड़ें और SMS भेजें" on="48" />}>
        <Card selected on={demo}>
          <Item
            title="Scan Worker Pass|वर्कर पास स्कैन करें"
            sub="Instant · verified ID|तुरंत · सत्यापित आईडी"
            icon={Camera}
            bg={c.brand}
            color="white"
          />
        </Card>
        <Sub center>or enter details|या जानकारी भरें</Sub>
        <Row>
          <View style={s.grow}>
            <Field label="Name|नाम" value="Sunita Devi|सुनीता देवी" />
          </View>
          <View style={s.grow}>
            <Field label="Phone|फ़ोन" value="98765 43123" numeric />
          </View>
        </Row>
        <Sub>Work|काम</Sub>
        <Chips
          items={['Cook|रसोइया', 'House help|घरेलू मदद', 'Driver|ड्राइवर', 'Car wash|कार सफ़ाई', 'Other|अन्य']}
        />
        <Sub>Pay|वेतन</Sub>
        <Seg items={['Monthly|मासिक', 'Per visit|प्रति बार']} active={pay} change={set} />
        <Field key={pay} label="Amount|राशि" value={pay ? '₹200' : '₹6,000'} />
      </Page>
    )
  if (id === '50')
    return (
      <Page title tab={4} footer={<Btn label="Save|सेव करें" on="48" />}>
        <Txt bold>Today · Thu, 4 Dec|आज · गुरुवार, 4 दिसंबर</Txt>
        {people.map((v, i) => (
          <Attendance key={v} i={i} />
        ))}
        <Card>
          <Toggle
            label="Evening reminder at 8 pm|रात 8 बजे रिमाइंडर"
            sub="If you forget, we’ll remind you.|अगर भूल गए तो याद दिलाएँगे।"
          />
        </Card>
        <Link label="View salary summary|वेतन देखें" on="51" />
      </Page>
    )
  if (id === '51')
    return (
      <Page
        title
        tab={4}
        footer={
          <Row>
            <Btn style={s.grow} kind="outline" label="Mark as paid|भुगतान हुआ" on="48" />
            <Btn style={s.grow} label="Share on WhatsApp|WhatsApp पर भेजें" on={demo} />
          </Row>
        }
      >
        <Card raised>
          <Sub center>To pay for November|नवंबर का भुगतान</Sub>
          <Txt center size={31} bold>
            ₹5,900
          </Txt>
          <Row>
            {['26', '2', '2'].map((n, i) => (
              <Card
                key={i}
                tone={[c.mint, c.cream, c.rose][i]}
                style={[s.grow, s.center, { padding: 9, gap: 4, borderWidth: 0 }]}
              >
                <H>{n}</H>
                <Sub>{['Present|हाज़िर', 'Late|देर', 'Absent|छुट्टी'][i]}</Sub>
              </Card>
            ))}
          </Row>
          {[
            'Monthly salary|मासिक वेतन',
            '2 days absent|2 दिन छुट्टी',
            'Extra Diwali cleaning|दिवाली सफ़ाई',
            'Total|कुल',
          ].map((x, i) => (
            <Item
              key={i}
              title={x}
              end={
                <Txt color={[c.ink, c.red, c.green, c.ink][i]} bold>
                  {['₹6,000', '− ₹400', '+ ₹300', '₹5,900'][i]}
                </Txt>
              }
            />
          ))}
        </Card>
        <Btn kind="link" label="+ Add extra task|+ अतिरिक्त काम" on={demo} />
      </Page>
    )
  if (id === '52')
    return (
      <Page title tab={4} footer={<Btn on="53" label="Register vehicle|वाहन दर्ज करें" />}>
        <Sub>Vehicle type|वाहन का प्रकार</Sub>
        <Chips items={['Car|कार', 'Bike|बाइक', 'Scooter|स्कूटर', 'Cycle|साइकिल']} />
        <Sub>Number plate|नंबर प्लेट</Sub>
        <Card style={s.center}>
          <Plate />
        </Card>
        <Field label="Model & colour|मॉडल और रंग" value="Maruti Swift · White|मारुति स्विफ्ट · सफ़ेद" />
        <Note
          icon={Shield}
          text="Anyone who scans your sticker sees only your flat number. Your phone number stays private.|स्कैन करने पर सिर्फ़ फ्लैट नंबर दिखेगा। फ़ोन नंबर निजी रहेगा।"
        />
      </Page>
    )
  if (id === '53')
    return (
      <Page title tab={4}>
        <Card raised>
          <Row style={{ flexWrap: 'wrap' }}>
            <Plate />
            <Badge color={c.green} bg={c.mint} text="Sticker active|स्टिकर सक्रिय" />
          </Row>
          <Sub>Maruti Swift · White|मारुति स्विफ्ट · सफ़ेद</Sub>
          <Tap on="54">
            <QR size={112} />
            <Sub center>Scan to message the owner|मालिक को संदेश के लिए स्कैन करें</Sub>
          </Tap>
          <Btn label="Order printed sticker · ₹49|स्टिकर मँगाएँ · ₹49" on={demo} />
          <Btn label="Download sticker|स्टिकर डाउनलोड करें" kind="outline" on={demo} />
        </Card>
        <Card>
          <Plate other />
          <Sub>Honda Activa · Grey|होंडा एक्टिवा · ग्रे</Sub>
        </Card>
        <Btn kind="link" label="Remove vehicle|वाहन हटाएँ" on={demo} />
        <Btn kind="outline" label="+ Add another vehicle|+ एक और वाहन" on="52" />
      </Page>
    )
  return (
    <Page
      title
      tab={4}
      footer={
        <>
          <Btn label="Send reply|जवाब भेजें" on="53" />
          <Btn kind="link" label="Report misuse|दुरुपयोग की रिपोर्ट" on="47" />
        </>
      }
    >
      <Card tone={c.cream}>
        <Plate />
        <Sub>Someone scanned your sticker · 2 min ago|स्टिकर स्कैन हुआ · 2 मिनट पहले</Sub>
        <Card>
          <H>Your car is blocking the gate. Please move it.|आपकी कार गेट पर है। कृपया हटा लें।</H>
        </Card>
        <Sub>Anonymous · Tower B parking|गुमनाम · टावर B पार्किंग</Sub>
      </Card>
      <H>Quick reply|त्वरित जवाब</H>
      <Chips
        items={[
          'Coming in 2 min|2 मिनट में आया',
          'Coming now|अभी आया',
          'Not my car|मेरी कार नहीं',
          'Please call the guard|गार्ड को बुलाएँ',
        ]}
      />
    </Page>
  )
}
