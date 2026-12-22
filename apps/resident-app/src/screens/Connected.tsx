import { useEffect, useState } from 'react'
import { AppState, TextInput, ActivityIndicator, View } from 'react-native'
import { Briefcase, House, Phone, ShieldCheck, Smartphone, Building2, MapPin } from 'lucide-react-native'
import {
  Page,
  H,
  Sub,
  Item,
  Stack,
  Field,
  Btn,
  Card,
  Note,
  c,
  s,
  Txt,
  Lang,
  Row,
  Chips,
  Tick,
  Link,
  useApp,
  Tile,
} from '../ui'
import { ApiError, indianPhone, type Session, type Place, type Block } from '../api/client'
import { useLive, local, explain, currentHome, homeLabel } from '../api/session'

function useList<T>(load: () => Promise<{ items: T[] }>, key: string, delay = 0) {
  const [state, set] = useState<{ key: string; items?: T[]; error?: string }>({ key: '' })
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (!key) return
    let active = true
    set({ key })
    const timer = setTimeout(() => {
      load()
        .then(({ items }) => {
          if (active) set({ key, items })
        })
        .catch((e) => {
          if (active) set({ key, error: explain(e) })
        })
    }, delay)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [key, attempt])
  const { items, error } = state.key === key ? state : {}
  const status =
    !key || items ? null : error ? (
      <Card>
        <Txt color={c.red}>{error}</Txt>
        <Link label="Retry|फिर प्रयास करें" on={() => retry((x) => x + 1)} />
      </Card>
    ) : (
      <ActivityIndicator color={c.brand} />
    )
  return { items, status, reload: () => retry((x) => x + 1) }
}
export function SignIn() {
  const { id, go, t, hi } = useApp()
  const { api, otp, challenge, run, report, login, resume } = useLive()
  const [phone, setPhone] = useState(otp?.phone ?? '')
  const [code, setCode] = useState('')
  const [now, tick] = useState(Date.now)
  const [blocked, block] = useState(0)
  const [invalid, expire] = useState(false)
  const [health, status] = useState('')
  const wait = Math.max(0, Math.ceil((Math.max(otp?.resendAt ?? 0, blocked) - now) / 1000))
  useEffect(() => {
    if (wait <= 0) return
    const timer = setTimeout(() => tick(Date.now()), 1000)
    return () => clearTimeout(timer)
  }, [wait, now])
  function request() {
    const number = indianPhone(phone)
    if (!number) return report('Enter a valid Indian mobile number.|सही भारतीय मोबाइल नंबर डालें।')
    if (wait && number === otp?.phone) {
      go('03')
      return
    }
    if (blocked > Date.now()) return
    return run(async () => {
      try {
        const r = await api.request(number)
        const at = Date.now()
        challenge({ phone: number, session: r.otp_session_id, resendAt: at + r.resend_after_s * 1000 })
        setCode('')
        expire(false)
        tick(at)
        go('03')
      } catch (e) {
        if (e instanceof ApiError && e.details.retry_after_s) {
          tick(Date.now())
          block(Date.now() + e.details.retry_after_s * 1000)
        }
        throw e
      }
    })
  }
  if (resume)
    return (
      <Page title="Sign in|लॉग इन" hideBack>
        <H>Phone verified|नंबर सत्यापित हुआ</H>
        <Btn label="Retry loading profile|प्रोफ़ाइल फिर लोड करें" on={() => run(() => login())} />
        <Link label="Sign out on this device|यहाँ लॉग आउट करें" on={() => run(api.forget)} />
      </Page>
    )
  if (id === '03' && otp) {
    const verify = () => {
      if (!/^\d{6}$/.test(code)) return report('Enter all six digits.|सभी छह अंक डालें।')
      return run(async () => {
        try {
          await login(code, hi)
        } catch (e) {
          if (e instanceof ApiError && (e.code === 'OTP_EXPIRED' || e.details.attempts_left === 0))
            expire(true)
          setCode('')
          throw e
        }
      })
    }
    return (
      <Page
        right={<Lang />}
        footer={
          <Btn
            disabled={invalid || code.length !== 6}
            label="Verify and continue|पुष्टि करें और आगे बढ़ें"
            on={verify}
          />
        }
      >
        <Tile icon={ShieldCheck} size={66} />
        <H>Enter the six-digit code|छह अंकों का कोड डालें</H>
        <Sub>
          {t('SMS sent to|कोड भेजा गया')} +91 ••••••{otp.phone.slice(-4)}
        </Sub>
        <TextInput
          value={code}
          accessibilityLabel={t('Verification code|सत्यापन कोड')}
          keyboardType="number-pad"
          textContentType="oneTimeCode"
          autoComplete="one-time-code"
          maxLength={6}
          style={[s.input, { fontSize: 25, letterSpacing: 9, textAlign: 'center' }]}
          onChangeText={(v) => setCode(v.replace(/\D/g, ''))}
        />
        <Row>
          <Link label="Change number|नंबर बदलें" on="02" />
          {wait ? (
            <Sub>
              {t('Resend in|फिर भेजें')} {wait}s
            </Sub>
          ) : (
            <Link label="Resend code|कोड फिर भेजें" on={request} />
          )}
        </Row>
      </Page>
    )
  }
  return (
    <Page
      right={<Lang />}
      footer={
        <Btn
          disabled={blocked > now}
          label={
            blocked > now
              ? `Retry in ${wait}s|${wait} सेकंड रुकें`
              : wait && otp?.phone === indianPhone(phone)
                ? 'Enter code|कोड डालें'
                : 'Send code|कोड भेजें'
          }
          on={request}
        />
      }
    >
      <Tile icon={Phone} size={66} />
      <H>What’s your mobile number?|आपका मोबाइल नंबर क्या है?</H>
      <Sub>
        We’ll request an SMS code to sign you in or create your account.|लॉग इन या नया खाता बनाने के लिए एसएमएस
        कोड मँगाएँगे।
      </Sub>
      <Row>
        <Txt bold>🇮🇳 +91</Txt>
        <View style={s.grow}>
          <Field placeholder="Mobile number|मोबाइल नंबर" value={phone} change={setPhone} numeric />
        </View>
      </Row>
      <Link
        label="Check server connection|सर्वर कनेक्शन जाँचें"
        on={() =>
          run(async () => {
            status('')
            await api.live()
            status('Server online. Checking services…|सर्वर चालू है।')
            await api.ready()
            status('Server and services ready|सर्वर और सेवाएँ तैयार हैं')
          })
        }
      />
      {!!health && <Sub>{health}</Sub>}
    </Page>
  )
}

export function RoleChoice() {
  const { mode, api, run } = useLive()
  return (
    <Page title="Get started|शुरू करें" hideBack right={<Lang />}>
      <H>How will you use Padosi?|आप पड़ोसी का उपयोग कैसे करेंगे?</H>
      <Sub>
        Choose your first role. You can add the other later. Roles can’t be removed.|अपनी पहली भूमिका चुनें। बाद में
        दूसरी जोड़ सकते हैं। भूमिका हटाई नहीं जा सकती।
      </Sub>
      <Card raised on={() => mode('resident')}>
        <Item
          icon={House}
          title="My home is in a colony|मैं कॉलोनी में रहता हूँ"
          sub="Join your neighbourhood|अपनी कॉलोनी से जुड़ें"
        />
      </Card>
      <Card raised on={() => mode('worker')}>
        <Item
          icon={Briefcase}
          title="I work in people’s homes|मैं घरों में काम करता हूँ"
          sub="Set up your worker profile|अपनी प्रोफ़ाइल बनाएँ"
        />
      </Card>
      <Link label="Log out|लॉग आउट" on={() => run(() => api.logout())} />
    </Page>
  )
}
export function FindColony() {
  const { hi, go, t } = useApp()
  const { api, selectPlace } = useLive()
  const [q, search] = useState('')
  const term = q.trim()
  const { items, status } = useList<Place>(() => api.search(term), term.length >= 2 ? term : '', 300)
  return (
    <Page step={2} footer={<Btn kind="outline" on="05" label="Can’t find your colony?|कॉलोनी नहीं मिली?" />}>
      <Tile icon={MapPin} />
      <H>Find your colony|अपनी कॉलोनी खोजें</H>
      <Field placeholder="Colony, area or city|कॉलोनी, इलाका या शहर" change={search} limit={80} />
      {term.length < 2 && <Sub>Enter at least two letters.|कम से कम दो अक्षर डालें।</Sub>}
      {status}
      {items?.length === 0 && (
        <Note text="No matching colonies. Try a different area or request a colony.|कॉलोनी नहीं मिली। दूसरा इलाका खोजें या अनुरोध भेजें।" />
      )}
      {items?.map((p) => (
        <Card
          key={p.id}
          on={() => {
            selectPlace(p)
            go('06')
          }}
          raised
        >
          <Item
            icon={Building2}
            title={local(p.name, hi)}
            sub={[local(p.area, hi), local(p.city, hi)].filter(Boolean).join(', ')}
          />
          {p.families > 0 && (
            <Sub>
              {p.families} {t('families already here|परिवार यहाँ हैं')}
            </Sub>
          )}
          {p.rwa_active && (
            <Txt color={c.green} size={13}>
              RWA active|आरडब्ल्यूए सक्रिय है
            </Txt>
          )}
        </Card>
      ))}
      <Link label="Go to home|होम पर जाएँ" on="14" />
    </Page>
  )
}

export function Founding() {
  const { api, run, report } = useLive()
  const [name, setName] = useState(''),
    [city, setCity] = useState(''),
    [pin, setPin] = useState(''),
    [role, setRole] = useState(0),
    [sent, done] = useState(false)
  if (sent)
    return (
      <Page title="Request received|अनुरोध मिला">
        <Tile icon={ShieldCheck} />
        <H>Thank you!|धन्यवाद!</H>
        <Sub>You can join once the colony has been added.|कॉलोनी जुड़ने के बाद आप शामिल हो सकते हैं।</Sub>
        <Btn label="Back to search|खोज पर वापस जाएँ" on="04" />
        <Link label="Go to home|होम पर जाएँ" on="14" />
      </Page>
    )
  function submit() {
    if (name.trim().length < 2 || city.trim().length < 2 || !/^([1-9]\d{5})$/.test(pin))
      return report('Enter the colony, city and six-digit PIN.|कॉलोनी, शहर और छह अंकों का पिन कोड डालें।')
    return run(async () => {
      await api.requestColony({
        name: name.trim(),
        city: city.trim(),
        pincode: pin,
        requester_role: role ? 'rwa_member' : 'resident',
      })
      done(true)
    })
  }
  return (
    <Page step={2} footer={<Btn on={submit} label="Request this colony|कॉलोनी जोड़ने का अनुरोध करें" />}>
      <H>Tell us about your colony|अपनी कॉलोनी के बारे में बताएँ</H>
      <Field label="Colony or society|कॉलोनी या सोसायटी" limit={100} change={setName} />
      <Field label="City|शहर" limit={60} change={setCity} />
      <Field label="Pincode|पिन कोड" numeric limit={6} change={setPin} />
      <Sub>I am a|मैं हूँ</Sub>
      <Chips items={['Resident|निवासी', 'RWA member|आरडब्ल्यूए सदस्य']} change={setRole} />
    </Page>
  )
}

export function Address({ place }: { place: Place }) {
  const { hi } = useApp()
  const { api, apply, run, reset, report } = useLive()
  const { items, status } = useList<Block>(() => api.blocks(place.id), place.id)
  const [selected, select] = useState(-1),
    [flat, edit] = useState(''),
    [role, choose] = useState(0),
    [consent, accept] = useState(false)
  const [joined, sent] = useState(false)
  const submit = () =>
    run(async () => {
      if (!joined) {
        if (!consent || !flat.trim() || !items || (items.length && !items[selected]))
          return report('Complete your address and consent first.|पता और सहमति ज़रूरी हैं।')
        await api.join({
          neighbourhood_id: place.id,
          ...(items.length ? { block_id: items[selected].id } : {}),
          flat_no: flat.trim(),
          role: (['owner', 'tenant', 'family'] as const)[role],
          consent: true,
        })
        sent(true)
      }
      apply(await api.me())
      reset('10')
    })
  return (
    <Page
      step={3}
      footer={
        <Btn
          label={joined ? 'Refresh status|स्थिति जाँचें' : 'Request to join|जुड़ने का अनुरोध करें'}
          on={submit}
          disabled={!joined && (!items || !consent || !flat.trim() || (!!items.length && selected < 0))}
        />
      }
    >
      <H>Tell us about your home|अपने घर का पता बताएँ</H>
      <Item icon={Building2} title={local(place.name, hi)} sub={local(place.city, hi)} />
      {joined ? (
        <Note text="Request submitted. Refresh to see your status.|अनुरोध भेजा गया। स्थिति फिर जाँचें।" />
      ) : (
        <>
          {status}
          {!!items?.length && (
            <>
              <Sub>Block / Tower|ब्लॉक / टावर</Sub>
              <Chips items={items.map((b) => local(b.name, hi))} active={selected} change={select} />
            </>
          )}
          <Field label="House / Flat no.|मकान / फ्लैट नं." limit={20} change={edit} />
          <Sub>I am a|मैं हूँ</Sub>
          <Chips items={['Owner|मालिक', 'Tenant|किरायेदार', 'Family member|परिवार का सदस्य']} change={choose} />
          <Tick
            initial={false}
            change={accept}
            label="I agree to share these details with my RWA.|मैं ये जानकारी अपनी आरडब्ल्यूए से साझा करने के लिए सहमत हूँ।"
          />
        </>
      )}
    </Page>
  )
}

export function MembershipStatus() {
  const { hi } = useApp()
  const { me, api, apply, run, reset, report } = useLive()
  const home = currentHome(me)
  const [confirm, ask] = useState(false)
  // Keep the status fresh while this page is visible, including a return
  // from the background. Ignore late reads after leaving or cancelling.
  useEffect(() => {
    if (!home) return
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const reload = () => {
      clearTimeout(timer)
      timer = setTimeout(async () => {
        try {
          const value = await api.me()
          if (active) apply(value)
        } catch (e) {
          if (active) report(explain(e))
        }
      }, 300)
    }
    let close = api.watch(reload)
    const subscription = AppState.addEventListener('change', (next) => {
      close()
      if (next === 'active') {
        close = api.watch(reload)
        reload()
      }
    })
    return () => {
      active = false
      clearTimeout(timer)
      subscription.remove()
      close()
    }
  }, [api, home?.id])
  const refresh = async () => {
    apply(await api.me())
    ask(false)
  }
  return (
    <Page title="My home|मेरा घर" footer={<Btn label="Go to home|होम पर जाएँ" on="14" />}>
      <Tile icon={House} size={62} />
      <H>{homeLabel(me!, hi)}</H>
      {home ? (
        <Card>
          <H>
            {home.status === 'verified'
              ? 'Verified resident|सत्यापित निवासी'
              : 'Verification in progress|सत्यापन जारी है'}
          </H>
          {home.status === 'pending' && (
            <Sub>Waiting for approval from your colony.|कॉलोनी की मंज़ूरी का इंतज़ार है।</Sub>
          )}
        </Card>
      ) : (
        <Btn label="Find your colony|कॉलोनी खोजें" on="04" />
      )}
      <Link label="Refresh status|स्थिति जाँचें" on={() => run(refresh)} />
      <Btn kind="outline" on="12" label="Edit profile|प्रोफ़ाइल बदलें" />
      {home?.status === 'pending' &&
        (confirm ? (
          <Card>
            <H>Cancel this request?|यह अनुरोध रद्द करें?</H>
            <Btn
              kind="danger"
              label="Yes, cancel request|हाँ, रद्द करें"
              on={() =>
                run(async () => {
                  await api.cancel(home.id)
                  apply({ ...me!, memberships: me!.memberships.filter((m) => m.id !== home.id) })
                  reset('04')
                })
              }
            />
            <Link label="Keep request|अनुरोध रखें" on={() => ask(false)} />
          </Card>
        ) : (
          <Link label="Cancel join request|जुड़ने का अनुरोध रद्द करें" on={() => ask(true)} />
        ))}
    </Page>
  )
}

export function EditProfile() {
  const { me, api, apply, run, reset, report } = useLive()
  const { toast } = useApp()
  const [name, edit] = useState(me?.name ?? ''),
    [about, setAbout] = useState(me?.about ?? '')
  function submit() {
    if (!name.trim()) return report('Please enter your name.|अपना नाम डालें।')
    return run(async () => {
      const profile = await api.update({ name: name.trim(), about: about.trim() })
      apply(profile)
      reset(profile.active_mode === 'worker' ? 'W09' : '14')
      toast('Profile saved|प्रोफ़ाइल सेव हो गई')
    })
  }
  return (
    <Page
      title="Your profile|आपकी प्रोफ़ाइल"
      right={<Lang />}
      footer={<Btn label="Save profile|प्रोफ़ाइल सेव करें" on={submit} />}
    >
      <Field label="Your name|आपका नाम" controlled value={name} change={edit} limit={60} />
      <Field
        multi
        label="About you (optional)|अपने बारे में (वैकल्पिक)"
        controlled
        value={about}
        change={setAbout}
        limit={160}
      />
      <Sub>{about.length} / 160</Sub>
    </Page>
  )
}

export function Devices() {
  const { api, run, me } = useLive()
  const { t } = useApp()
  const { items, status, reload } = useList<Session>(() => api.sessions(), me!.id)
  const [confirm, ask] = useState('')
  const actions = (id: string, label: string) =>
    confirm !== id ? (
      <Link label={label} on={() => ask(id)} />
    ) : (
      <Stack>
        <Txt>
          {id === 'all'
            ? 'Sign out everywhere, including this phone?|इस फ़ोन सहित सभी डिवाइस से लॉग आउट करें?'
            : 'Sign this device out?|इस डिवाइस से लॉग आउट करें?'}
        </Txt>
        <Btn
          kind="danger"
          label="Confirm sign out|लॉग आउट की पुष्टि करें"
          on={() =>
            run(async () => {
              if (id === 'all') return api.logout(true)
              try {
                await api.revoke(id)
              } catch (e) {
                if (!(e instanceof ApiError && e.code === 'NOT_FOUND')) throw e
              }
              ask('')
              reload()
            })
          }
        />
        <Link label="Cancel|रद्द करें" on={() => ask('')} />
      </Stack>
    )
  return (
    <Page title="Signed-in devices|लॉग इन डिवाइस">
      {status}
      {items?.map((d) => (
        <Card key={d.id}>
          <Item
            icon={Smartphone}
            title={d.model || d.platform}
            sub={[d.platform, d.app_version].filter(Boolean).join(' · ')}
          />
          <Sub>
            {t(d.last_seen_at ? 'Last active|आखिरी बार सक्रिय' : 'Signed in|लॉग इन किया')} ·{' '}
            {new Date(d.last_seen_at || d.created_at).toLocaleString()}
          </Sub>
          {d.current ? (
            <Txt color={c.green}>This device|यह डिवाइस</Txt>
          ) : (
            actions(d.id, 'Sign out device|डिवाइस लॉग आउट करें')
          )}
        </Card>
      ))}
      {actions('all', 'Log out of all devices|सभी डिवाइस से लॉग आउट करें')}
    </Page>
  )
}

export function ConnectedScreen() {
  const { id } = useApp()
  const { me, place, resume } = useLive()
  if (!me || resume) return <SignIn />
  if (!me.roles.length) return <RoleChoice />
  switch (id) {
    case '04':
      return currentHome(me) ? <MembershipStatus /> : <FindColony />
    case '05':
      return <Founding />
    case '06':
      return place ? <Address place={place} /> : <FindColony />
    case '10':
      return <MembershipStatus />
    case '12':
    case 'W04':
      return <EditProfile />
    case 'devices':
      return <Devices />
    default:
      return null
  }
}
