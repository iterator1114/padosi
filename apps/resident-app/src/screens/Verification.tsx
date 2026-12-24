import { useEffect, useState } from 'react'
import { ActivityIndicator, Share } from 'react-native'
import { Building2, CheckCircle2, Circle, FileUp, House, ShieldCheck, Users } from 'lucide-react-native'
import {
  Page,
  H,
  Sub,
  Item,
  Field,
  Btn,
  Card,
  Note,
  c,
  Txt,
  Lang,
  Row,
  Chips,
  Link,
  useApp,
  Tile,
  Progress,
} from '../ui'
import {
  ApiError,
  vouchId,
  type Method,
  type Verification,
  type Neighbour,
  type VouchCard,
} from '../api/client'
import { useLive, local, explain, currentHome, homeLabel } from '../api/session'
import { pickProof, putWithProgress } from '../api/proof'
import { useList } from './useList'

const methods = {
  vouch: 'Ask neighbours|पड़ोसियों से पूछें',
  document: 'Upload a document|दस्तावेज़ अपलोड करें',
  rwa_approval: 'Request RWA approval|आरडब्ल्यूए की मंज़ूरी माँगें',
}
const docs = {
  electricity_bill: 'Electricity bill|बिजली बिल',
  rent_agreement: 'Rent agreement|किरायानामा',
  id_with_address: 'ID with address|पते वाला पहचान पत्र',
}
const answers = {
  sent: 'Waiting|प्रतीक्षा में',
  vouched: 'Confirmed|पुष्टि हुई',
  declined: 'Declined|मना किया',
  expired: 'Expired|समय समाप्त',
}
const reasons = {
  own_request: 'You cannot confirm your own address.|आप अपने पते की पुष्टि नहीं कर सकते।',
  same_home: 'A neighbour from another home must confirm.|दूसरे घर का पड़ोसी पुष्टि कर सकता है।',
  too_new: 'You can confirm after 30 days as a verified resident.|सत्यापन के 30 दिन बाद आप पुष्टि कर सकते हैं।',
  not_pending: 'This request has closed.|यह अनुरोध बंद हो चुका है।',
  monthly_limit:
    'You reached the limit of five confirmations in 30 days.|30 दिन में पाँच पुष्टियों की सीमा पूरी हुई।',
}
function Retry() {
  const { residency: r } = useLive()
  return r.error ? (
    <Card>
      <Txt color={c.red}>{explain(r.error)}</Txt>
      <Link label="Retry|फिर प्रयास करें" on={r.reload} />
    </Card>
  ) : null
}
function Methods({ value: v }: { value: Verification }) {
  const { api, run, reset, residency } = useLive()
  const { go } = useApp()
  const choose = (method: Method) => {
    if (method === 'document') return go('08')
    void run(async () => {
      try {
        residency.remember(await api.choose(v.membership_id, { method }))
        if (method === 'vouch') go('09')
        else reset('10')
      } catch (e) {
        residency.reload()
        throw e
      }
    })
  }
  return (
    <>
      <H>Choose how to verify your address|पते की पुष्टि का तरीका चुनें</H>
      {v.methods_available.map((method) => (
        <Card key={method} on={() => choose(method)} raised>
          <Item
            icon={{ document: FileUp, rwa_approval: Building2, vouch: Users }[method]}
            title={methods[method]}
            sub={
              {
                document: 'Submit a bill, rent agreement or ID.|बिल, किरायानामा या पहचान पत्र भेजें।',
                vouch: 'Get confirmation from two different homes.|दो अलग घरों से पुष्टि लें।',
                rwa_approval: 'Your committee will review your address.|आपकी समिति पता जाँचेगी।',
              }[method]
            }
          />
        </Card>
      ))}
      <Link label="View status|स्थिति देखें" on="10" />
    </>
  )
}
function DocumentForm({ value: v }: { value: Verification }) {
  const { api, run, reset, residency, setProgress } = useLive()
  const [kind, setKind] = useState(0)
  const [file, setFile] = useState<Awaited<ReturnType<typeof pickProof>>>()
  const submit = () =>
    run(async () => {
      if (!file) return
      setProgress(0)
      try {
        const type = (['electricity_bill', 'rent_agreement', 'id_with_address'] as const)[kind]
        const next = await api.submitProof(v.membership_id, type, file.proof, putWithProgress(setProgress))
        residency.remember(next)
        reset('10')
      } catch (e) {
        residency.reload()
        if (e instanceof ApiError && e.code === 'UPSTREAM_UNAVAILABLE')
          throw new ApiError('STORAGE_UNAVAILABLE')
        throw e
      } finally {
        setProgress(undefined)
      }
    })
  return (
    <Page
      title={methods.document}
      footer={<Btn label="Submit for verification|सत्यापन के लिए भेजें" disabled={!file} on={submit} />}
    >
      <H>Proof of residence|निवास का प्रमाण</H>
      <Sub>
        Choose a document showing your name and current address. Your RWA or the Padosi team will review
        it.|नाम और पता दिखाने वाला दस्तावेज़ चुनें। आरडब्ल्यूए या पड़ोसी टीम इसकी जाँच करेगी।
      </Sub>
      {v.document?.status === 'submitted' && (
        <Note text="Submitting replaces your previous document.|नया दस्तावेज़ पिछले दस्तावेज़ की जगह लेगा।" />
      )}
      <Chips items={Object.values(docs)} active={kind} change={setKind} />
      <Card>
        <Tile icon={FileUp} />
        <Txt bold>{file?.name || 'JPG, PNG or PDF · 5 MB max|JPG, PNG या PDF · अधिकतम 5 MB'}</Txt>
        {file && <Sub>{Math.ceil(file.proof.bytes.byteLength / 1024)} KB</Sub>}
        <Btn
          kind="outline"
          label={file ? 'Change file|फ़ाइल बदलें' : 'Choose file|फ़ाइल चुनें'}
          on={() =>
            run(async () => {
              const next = await pickProof()
              if (next) setFile(next)
            })
          }
        />
      </Card>
      <Link label="Change verification method|सत्यापन का तरीका बदलें" on="07" />
    </Page>
  )
}
function Ask({ value: v }: { value: Verification }) {
  const { api, run, reset, residency } = useLive()
  const { hi, t } = useApp()
  const [q, search] = useState('')
  const [selected, pick] = useState<Neighbour[]>([])
  const { items, status, reload } = useList(() => api.neighbours(q), v.membership_id + ':' + q.trim(), 300)
  const available = Math.max(
    0,
    Math.min(
      2,
      v.vouches.needed - v.vouches.confirmed,
      5 - v.vouches.items.filter((x) => x.status === 'sent').length,
    ),
  )
  const toggle = (n: Neighbour) =>
    pick((prev) =>
      prev.some((x) => x.id === n.id)
        ? prev.filter((x) => x.id !== n.id)
        : prev.length < available
          ? [...prev, n]
          : prev,
    )
  const send = () =>
    run(async () => {
      try {
        residency.remember(await api.requestVouches(selected.map((x) => x.id)))
        reset('10')
      } catch (e) {
        pick([])
        reload()
        residency.reload()
        throw e
      }
    })
  return (
    <Page
      title={methods.vouch}
      footer={
        <Btn
          label={
            selected.length
              ? `Send requests (${selected.length})|अनुरोध भेजें (${selected.length})`
              : 'Send requests|अनुरोध भेजें'
          }
          disabled={!selected.length || selected.length > available}
          on={send}
        />
      }
    >
      <H>Pick verified neighbours|सत्यापित पड़ोसी चुनें</H>
      <Sub>
        {available
          ? `Choose up to ${available}. Only neighbours verified for 30 days can confirm.|अधिकतम ${available} चुनें। सत्यापित पड़ोसी 30 दिन बाद पुष्टि कर सकते हैं।`
          : 'You have five requests waiting. Check your status.|पाँच अनुरोध लंबित हैं। स्थिति देखें।'}
      </Sub>
      <Field placeholder="Search by name or block|नाम या ब्लॉक खोजें" change={search} limit={60} />
      {selected.map((n) => (
        <Link
          key={n.id}
          label={'× ' + (n.name || local(n.block, hi) || t('Neighbour|पड़ोसी'))}
          on={() => toggle(n)}
        />
      ))}
      {status}
      {items?.length === 0 && (
        <Note text="No eligible neighbours found. Try a different search or another method.|पात्र पड़ोसी नहीं मिले। फिर खोजें या दूसरा तरीका चुनें।" />
      )}
      {items?.map((n) => {
        const yes = selected.some((x) => x.id === n.id)
        return (
          <Card
            key={n.id}
            tone={yes ? c.lilac : 'white'}
            on={yes || selected.length < available ? () => toggle(n) : undefined}
          >
            <Item
              title={n.name || 'Neighbour|पड़ोसी'}
              sub={local(n.block, hi)}
              icon={yes ? CheckCircle2 : Circle}
            />
          </Card>
        )
      })}
      <Btn
        kind="outline"
        label="Share request link|अनुरोध का लिंक साझा करें"
        on={() =>
          run(async () => {
            await Share.share({
              message:
                t('Please confirm my address in Padosi.|पड़ोसी में मेरे पते की पुष्टि करें।') +
                '\n' +
                'padosi://vouch/' +
                v.membership_id,
            })
          })
        }
      />
      <Link label="Change verification method|सत्यापन का तरीका बदलें" on="07" />
    </Page>
  )
}
function Status({ value: v }: { value: Verification }) {
  const { hi } = useApp()
  const { me, api, apply, run, reset, residency } = useLive()
  const [confirm, ask] = useState(false)
  const date = (s: string) => new Date(s).toLocaleDateString(hi ? 'hi-IN' : 'en-IN')
  const doc = v.document
  if (v.status === 'rejected' || v.status === 'expired')
    return (
      <Card>
        <H>
          {v.status === 'expired'
            ? 'Join request expired|अनुरोध का समय समाप्त'
            : 'Join request rejected|अनुरोध अस्वीकार हुआ'}
        </H>
        {!!v.reason && <Sub>{v.reason}</Sub>}
        <Btn label="Enter address again|पता फिर से भरें" on="04" />
      </Card>
    )
  if (v.status === 'verified')
    return <Note icon={ShieldCheck} bg={c.mint} color={c.green} text="Verified resident|सत्यापित निवासी" />
  return (
    <>
      <Card>
        <H>Verification in progress|सत्यापन जारी है</H>
        {v.method === 'rwa_approval' && (
          <Sub>Waiting for your RWA to review your request.|आरडब्ल्यूए की मंज़ूरी की प्रतीक्षा है।</Sub>
        )}
        {!!v.expires_at && (
          <Sub>{`Request expires on ${date(v.expires_at)}|अनुरोध की अंतिम तारीख ${date(v.expires_at)}`}</Sub>
        )}
        {(v.method === 'vouch' || v.vouches.items.length > 0) && (
          <>
            <Txt
              bold
            >{`${v.vouches.confirmed} of ${v.vouches.needed} neighbours confirmed|${v.vouches.needed} में से ${v.vouches.confirmed} पड़ोसियों ने पुष्टि की`}</Txt>
            <Progress fraction={Math.min(1, v.vouches.confirmed / v.vouches.needed)} />
            {v.vouches.items.map((n) => (
              <Row key={n.id}>
                <Txt flex>{n.name || 'Neighbour|पड़ोसी'}</Txt>
                <Sub>{answers[n.status]}</Sub>
              </Row>
            ))}
            {v.method === 'vouch' && <Link label={methods.vouch} on="09" />}
          </>
        )}
        {doc && (
          <>
            <Txt bold>{docs[doc.doc_type]}</Txt>
            <Sub>
              {
                {
                  submitted: 'Under review|जाँच जारी है',
                  approved: 'Approved|स्वीकृत',
                  rejected: 'Another document needed|दूसरा दस्तावेज़ चाहिए',
                  closed: 'Review closed|जाँच समाप्त',
                }[doc.status]
              }
            </Sub>
            {!!doc.reason && <Txt color={c.red}>{doc.reason}</Txt>}
            {v.methods_available.includes('document') && (
              <Link
                label={
                  doc.status === 'rejected'
                    ? 'Upload another document|दूसरा दस्तावेज़ भेजें'
                    : 'Replace document|दस्तावेज़ बदलें'
                }
                on="08"
              />
            )}
          </>
        )}
        <Btn
          kind={v.method ? 'outline' : 'primary'}
          label={
            v.method
              ? 'Change verification method|सत्यापन का तरीका बदलें'
              : 'Choose verification method|सत्यापन का तरीका चुनें'
          }
          on="07"
        />
      </Card>
      {confirm ? (
        <Card>
          <H>Cancel this request?|यह अनुरोध रद्द करें?</H>
          <Btn
            kind="danger"
            label="Yes, cancel request|हाँ, रद्द करें"
            on={() =>
              run(async () => {
                await api.cancel(v.membership_id)
                apply({ ...me!, memberships: me!.memberships.filter((m) => m.id !== v.membership_id) })
                residency.reload()
                reset('04')
              })
            }
          />
          <Link label="Keep request|अनुरोध रखें" on={() => ask(false)} />
        </Card>
      ) : (
        <Link label="Cancel join request|जुड़ने का अनुरोध रद्द करें" on={() => ask(true)} />
      )}
    </>
  )
}
export function VerificationScreen() {
  const { hi, id } = useApp()
  const {
    me,
    residency: { status: v, error, reload },
  } = useLive()
  const pending = v?.status === 'pending'
  if (pending && id === '08' && v.methods_available.includes('document')) return <DocumentForm value={v} />
  if (pending && id === '09' && v.methods_available.includes('vouch')) return <Ask value={v} />
  return (
    <Page title="My home|मेरा घर" right={<Lang />} footer={<Btn label="Go to home|होम पर जाएँ" on="14" />}>
      {currentHome(me) && <Item icon={House} title={homeLabel(me!, hi)} />}
      <Retry />
      {v === undefined && !error && <ActivityIndicator color={c.brand} />}
      {v === null && <Btn label="Find your colony|कॉलोनी खोजें" on="04" />}
      {pending && v.document_blocked_until && (
        <Note
          text={`Document uploads paused until ${new Date(v.document_blocked_until).toLocaleDateString('en-IN')}.|${new Date(v.document_blocked_until).toLocaleDateString('hi-IN')} तक दस्तावेज़ अपलोड बंद हैं।`}
        />
      )}
      {v && (pending && id === '07' ? <Methods value={v} /> : <Status value={v} />)}
      <Link label="Refresh status|स्थिति जाँचें" on={reload} />
      <Btn kind="outline" on="12" label="Edit profile|प्रोफ़ाइल बदलें" />
    </Page>
  )
}

function RequestCard({ id }: { id: string }) {
  const { api, run, residency, openCard } = useLive()
  const { hi, toast } = useApp()
  const [value, show] = useState<VouchCard>()
  const [error, fail] = useState('')
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let active = true
    show(undefined)
    fail('')
    api
      .vouchCard(id)
      .then((card) => {
        if (active) show(card)
      })
      .catch((e) => {
        if (active) fail(explain(e))
      })
    return () => {
      active = false
    }
  }, [api, id, attempt])
  const answer = (choice: 'yes' | 'no') =>
    run(async () => {
      try {
        await api.answer(id, choice)
        toast(choice === 'yes' ? 'Address confirmed|पते की पुष्टि हुई' : 'Request declined|अनुरोध अस्वीकार किया')
      } finally {
        retry((n) => n + 1)
        residency.reload()
      }
    })
  return (
    <Card>
      <H>Confirm a neighbour’s address|पड़ोसी के पते की पुष्टि करें</H>
      {error ? (
        <Txt color={c.red}>{error}</Txt>
      ) : !value ? (
        <ActivityIndicator color={c.brand} />
      ) : (
        <>
          <Item
            icon={House}
            title={value.name || 'Resident|निवासी'}
            sub={[local(value.block, hi), value.unit_label].filter(Boolean).join(' · ')}
          />
          {value.my_answer && value.my_answer !== 'sent' && <Note text={answers[value.my_answer]} />}
          {!value.can_vouch ? (
            <Sub>{reasons[value.why_not || 'not_pending']}</Sub>
          ) : (
            <>
              <Sub>
                Does this person live here? Confirm only if you know them.|क्या यह व्यक्ति यहाँ रहता है? पहचानने पर
                ही पुष्टि करें।
              </Sub>
              {value.my_answer !== 'vouched' && (
                <Btn label="Yes, they live here|हाँ, ये यहाँ रहते हैं" on={() => answer('yes')} />
              )}
              {value.my_answer !== 'declined' && (
                <Btn kind="outline" label="No, decline|नहीं, अस्वीकार करें" on={() => answer('no')} />
              )}
            </>
          )}
        </>
      )}
      <Link label="Refresh request|अनुरोध रीफ़्रेश करें" on={() => retry((n) => n + 1)} />
      <Link label="Close request|अनुरोध बंद करें" on={() => openCard(undefined)} />
    </Card>
  )
}
export function Inbox() {
  const { hi } = useApp()
  const {
    residency: { requests, reload, error },
    cardId,
    openCard,
  } = useLive()
  const [link, edit] = useState('')
  const target = vouchId(link.trim().split(/\s+/).at(-1) || '')
  return (
    <Page title right={<Lang />}>
      {cardId ? (
        <RequestCard key={cardId} id={cardId} />
      ) : (
        <>
          <H>Neighbour requests|पड़ोसियों के अनुरोध</H>
          <Retry />
          {!error && !requests && <ActivityIndicator color={c.brand} />}
          {!error && requests?.length === 0 && (
            <Note text="No requests waiting for you.|कोई अनुरोध लंबित नहीं है।" />
          )}
          {requests?.map((n) => (
            <Card key={n.membership_id} on={() => openCard(n.membership_id)}>
              <Item
                title={n.name || 'Resident|निवासी'}
                sub={[local(n.block, hi), n.unit_label].filter(Boolean).join(' · ')}
                icon={Users}
              />
            </Card>
          ))}
          <Link label="Refresh requests|अनुरोध रीफ़्रेश करें" on={reload} />
          <Field
            label="Have a shared request link?|अनुरोध का लिंक मिला है?"
            placeholder="padosi://vouch/…"
            limit={240}
            change={edit}
          />
          <Btn
            disabled={!target}
            kind="outline"
            label="Open request|अनुरोध खोलें"
            on={() => {
              edit('')
              openCard(target)
            }}
          />
        </>
      )}
    </Page>
  )
}
