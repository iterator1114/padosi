import React from 'react'
import { Clock, CheckCircle2, FileText, Zap, TriangleAlert, Download, History } from 'lucide-react-native'
import {
  Page,
  Txt,
  H,
  Sub,
  Card,
  Btn,
  Item,
  Stack,
  Row,
  Line,
  Space,
  Note,
  Tile,
  Hero,
  Link,
  useApp,
  c,
  s,
  Badge,
  Sheet,
} from '../ui'
import { Route, screens } from '../routes'

import { Skeleton } from './Community'
const bill = 'Maintenance · November|रखरखाव · नवंबर'
const entries = [
  ['Maintenance|रखरखाव', '₹2,000'],
  ['Sinking fund|रिज़र्व फ़ंड', '₹300'],
  ['Parking charges|पार्किंग शुल्क', '₹200'],
  ['Late fee|विलंब शुल्क', '₹50'],
]
function Detail() {
  return (
    <Page title={screens['29']} tab={3} footer={<Btn label="Pay ₹2,550 via UPI|UPI से ₹2,550 भरें" on="29b" />}>
      <Card raised style={s.center}>
        <Txt bold size={30}>
          ₹2,550
        </Txt>
        <Badge text="Overdue · 5 days|5 दिन बकाया" bg={c.rose} color={c.red} />
        <Sub>Shanti Nagar · C-204|शांति नगर · C-204</Sub>
      </Card>
      <Card>
        <H>Charge breakup|शुल्क विवरण</H>
        {entries.map(([title, v]) => (
          <Row key={v}>
            <Txt flex color={v === '₹50' ? c.red : c.muted}>
              {title}
            </Txt>
            <Txt>{v}</Txt>
          </Row>
        ))}
        <Line />
        <Row>
          <Txt flex bold>
            Total payable|कुल भुगतान
          </Txt>
          <H>₹2,550</H>
        </Row>
      </Card>
      <Note
        text="No extra UPI convenience charges|UPI पर कोई अतिरिक्त शुल्क नहीं"
        icon={CheckCircle2}
        bg={c.mint}
        color={c.green}
      />
    </Page>
  )
}
export default function Bills() {
  const { id, toast, back } = useApp()
  if (id === '29') return <Detail />
  if (id === '29b')
    return (
      <Sheet background={<Detail />}>
        <H>Pay with|भुगतान का तरीका</H>
        <Sub>₹2,550 to Shanti Nagar RWA|शांति नगर RWA को ₹2,550</Sub>
        {['Google Pay', 'PhonePe', 'Paytm', 'BHIM', 'Other UPI apps|अन्य UPI ऐप'].map((v, i) => (
          <React.Fragment key={v}>
            <Item
              avatar={['G', 'पे', 'P', 'B', '↗'][i]}
              title={v}
              on={(['30a', '30b', '30c', '30a', '30b'] as Route[])[i]}
            />
            <Line />
          </React.Fragment>
        ))}
        <Sub center>Demo only · No money will move|डेमो · कोई लेन-देन नहीं होगा</Sub>
        <Btn kind="link" on={back} label="Cancel|रद्द करें" />
      </Sheet>
    )
  if (id.startsWith('30') || id === '28e') {
    const done = id === '30a',
      pending = id === '30b',
      empty = id === '28e'
    const color = done || empty ? c.green : pending ? c.amber : c.red
    return (
      <Page
        tab={3}
        style={{ paddingTop: 55 }}
        footer={
          empty ? undefined : (
            <>
              <Btn
                kind={pending ? 'outline' : 'primary'}
                label={
                  done
                    ? 'Download receipt|रसीद डाउनलोड करें'
                    : pending
                      ? 'Check status|स्थिति देखें'
                      : 'Try again|फिर कोशिश करें'
                }
                on={done ? '31' : pending ? '30a' : '29b'}
              />
              <Btn
                kind="link"
                label={id === '30c' ? 'Pay with another app|दूसरे ऐप से भरें' : 'Back to bills|बिल पर जाएँ'}
                on={id === '30c' ? '29b' : '28'}
              />
            </>
          )
        }
      >
        {empty && <Space />}
        <Stack style={s.center}>
          <Tile
            round
            size={88}
            color={color}
            bg={done || empty ? c.mint : pending ? c.cream : c.rose}
            icon={done || empty ? CheckCircle2 : pending ? Clock : TriangleAlert}
          />
          <Txt size={23} bold center>
            {screens[id]}
          </Txt>
          <Sub center>
            {done
              ? '₹2,550 paid to Shanti Nagar RWA|शांति नगर RWA को ₹2,550 मिले'
              : empty
                ? 'There’s nothing due at the moment.|अभी कुछ भी बकाया नहीं है।'
                : pending
                  ? 'Your bank hasn’t confirmed this payment yet.|बैंक ने अभी पुष्टि नहीं की है।'
                  : 'No money was debited from your account.|आपके खाते से पैसे नहीं कटे।'}
          </Sub>
          {empty && <Link label="View receipts|रसीद देखें" on="31" />}
        </Stack>
        {empty ? (
          <Space />
        ) : done ? (
          <>
            <Note
              text="Payment received by RWA|RWA को भुगतान मिला"
              bg={c.mint}
              color={c.green}
              icon={CheckCircle2}
            />
            <Card>
              <Item title="Amount|राशि" end={<H>₹2,550</H>} />
              <Line />
              <Item title="Date|तारीख" sub="3 Dec · 10:42 AM|3 दिसंबर · सुबह 10:42" />
              <Item title="ID" sub="PDS-NOV-204" />
            </Card>
          </>
        ) : (
          <Note
            text={
              pending
                ? 'Please wait before trying again.|फिर कोशिश करने से पहले प्रतीक्षा करें।'
                : 'Bank server unavailable|बैंक सर्वर उपलब्ध नहीं'
            }
            icon={Clock}
            bg={pending ? c.cream : c.rose}
            color={color}
          />
        )}
      </Page>
    )
  }
  if (id === '31')
    return (
      <Page title tab={3}>
        <Card tone={c.mint}>
          <Sub>Total paid this year|इस साल का कुल भुगतान</Sub>
          <Txt size={27} bold>
            ₹27,450
          </Txt>
        </Card>
        {['November|नवंबर', 'October|अक्टूबर', 'September|सितंबर'].map((m, i) => (
          <Stack key={m}>
            <H>{m}</H>
            <Card>
              {['Maintenance|रखरखाव', 'Water|पानी'].map((v, j) => (
                <Item
                  key={j}
                  title={v}
                  icon={FileText}
                  sub={j ? '₹950' : i ? '₹2,500' : '₹2,550'}
                  on={() => toast('Receipt preview only|सिर्फ़ रसीद का डेमो')}
                  end={<Download size={19} color={c.brand} />}
                />
              ))}
            </Card>
          </Stack>
        ))}
      </Page>
    )
  const fresh = id === '28-new'
  return (
    <Page title={screens['28']} hideBack tab={3} right={<Link label="↻" on="28-refresh" />}>
      {id === '28-refresh' && <Link label="Checking for new bills…|नए बिल देख रहे हैं…" on="28-new" />}
      <Hero>
        <Txt size={14} color="white">
          Total due|कुल बकाया
        </Txt>
        <Txt bold color="white" size={30}>
          {fresh ? '₹3,850' : '₹3,500'}
        </Txt>
        <Txt size={13} color="white">
          {fresh ? '3 bills · 1 overdue|3 बिल · 1 बकाया' : '2 bills · 1 overdue|2 बिल · 1 बकाया'}
        </Txt>
        <Btn kind="white" label={fresh ? 'Pay ₹3,850|₹3,850 भरें' : 'Pay ₹3,500|₹3,500 भरें'} on="29" />
      </Hero>
      {id === '28-loading' ? (
        <Skeleton on="28" />
      ) : (
        <>
          {fresh && (
            <Card on="29" selected>
              <Item icon={Zap} title="Water charges · Dec|पानी · दिसंबर" end={<Txt bold>₹350</Txt>} />
              <Badge text="New|नया" />
            </Card>
          )}
          <Card on="29">
            <Item
              icon={FileText}
              title={bill}
              bg={c.rose}
              color={c.red}
              sub="Due 28 Nov|28 नवंबर तक"
              end={<Txt bold>₹2,550</Txt>}
            />
            <Badge text="Overdue · 5 days|5 दिन बकाया" bg={c.rose} color={c.red} />
          </Card>
          <Card on="29">
            <Item
              icon={Zap}
              title="Water · November|पानी · नवंबर"
              bg={c.cream}
              color={c.amber}
              sub="Due 10 Dec|10 दिसंबर तक"
              end={<Txt bold>₹950</Txt>}
            />
            <Badge text="Due soon|जल्द भरें" bg={c.cream} color={c.amber} />
          </Card>
          <Card>
            <Item icon={History} title="Past bills|पुराने बिल" sub="View receipts|रसीदें देखें" on="31" />
          </Card>
        </>
      )}
    </Page>
  )
}
