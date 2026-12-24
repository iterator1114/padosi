import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { Platform } from 'react-native'
import { randomUUID } from 'expo-crypto'
import * as SecureStore from 'expo-secure-store'
import {
  apiBase,
  apiTarget,
  createApi,
  ApiError,
  type Api,
  type Profile,
  type Place,
  type Role,
  type LocalText,
} from './client'
import type { Route } from '../routes'
import { useResidency } from './residency'
import config from '../../app.json'

const target = apiTarget(process.env.EXPO_PUBLIC_API_URL)
export const configured = !!target
export const local = (value: LocalText | null | undefined, hi: boolean) =>
  (hi && value?.hi) || value?.en || ''
export const currentHome = (me?: Profile) =>
  me?.memberships.find((m) => m.status === 'verified' || m.status === 'pending')
export const homeLabel = (me: Profile, hi: boolean) => {
  const m = currentHome(me)
  return m
    ? [local(m.colony, hi), local(m.block, hi), m.unit_label].filter(Boolean).join(' · ')
    : 'Find your colony|अपनी कॉलोनी खोजें'
}

export function explain(e: unknown) {
  if (!(e instanceof ApiError)) return 'Could not finish. Please try again.|पूरा नहीं हुआ। फिर कोशिश करें।'
  const wait = e.details.retry_after_s
  const attempts = e.details.attempts_left
  switch (e.code) {
    case 'CONFIG':
      return 'Check the API URL. Use HTTPS for release builds.|एपीआई का पता जाँचें।'
    case 'NETWORK':
      return 'Cannot reach the server. Check your connection and retry.|सर्वर से संपर्क नहीं हुआ। इंटरनेट जाँचें।'
    case 'OTP_INVALID':
      return attempts === 0
        ? 'Request a new code.|नया कोड मँगाएँ।'
        : attempts != null
          ? `Incorrect code. ${attempts} attempts left.|गलत कोड। ${attempts} प्रयास बाकी हैं।`
          : 'Incorrect code.|गलत कोड।'
    case 'OTP_EXPIRED':
      return 'That code expired. Request another.|कोड की अवधि खत्म हो गई। नया कोड मँगाएँ।'
    case 'RATE_LIMITED':
      return wait
        ? `Please retry in ${wait} seconds.|${wait} सेकंड बाद फिर प्रयास करें।`
        : 'Too many requests. Try later.|कुछ देर बाद फिर प्रयास करें।'
    case 'NOT_FOUND':
      return 'This is no longer available. Refresh and retry.|अब उपलब्ध नहीं है। फिर जाँचें।'
    case 'TOKEN_INVALID':
    case 'TOKEN_EXPIRED':
      return 'Session ended. Sign in again.|सत्र समाप्त हुआ। फिर से लॉग इन करें।'
    case 'MEMBERSHIP_REQUIRED':
    case 'ROLE_FORBIDDEN':
      return 'Only eligible verified neighbours can confirm this address.|सिर्फ़ पात्र सत्यापित पड़ोसी इस पते की पुष्टि कर सकते हैं।'
    case 'BAD_PROOF':
      return 'Choose a readable JPG, PNG or PDF up to 5 MB.|5 MB तक की JPG, PNG या PDF चुनें।'
    case 'STORAGE_UNAVAILABLE':
      return 'Document storage is unavailable. Try another method or retry later.|दस्तावेज़ सेवा उपलब्ध नहीं है। दूसरा तरीका चुनें।'
    case 'UPLOAD_FAILED':
      return 'Upload failed. Choose the file again or retry.|अपलोड नहीं हुआ। फ़ाइल फिर से चुनें या दोबारा कोशिश करें।'
    case 'UPSTREAM_UNAVAILABLE':
      return 'SMS service unavailable. Please retry.|एसएमएस सेवा उपलब्ध नहीं है। फिर कोशिश करें।'
    case 'USER_RESTRICTED':
      return 'Account restricted. Contact support.|खाते पर रोक है। सहायता से संपर्क करें।'
    case 'VALIDATION_FAILED':
      if (e.details.issues?.some((x) => x.path === 'upload_id'))
        return 'Choose your document and submit again.|दस्तावेज़ चुनकर फिर से भेजें।'
      if (e.details.issues?.some((x) => x.path === 'membership_ids'))
        return 'The list has changed. Please choose eligible neighbours again.|सूची बदली है। पात्र पड़ोसी फिर से चुनें।'
      return e.details.issues?.some((x) => x.path === 'flat_no')
        ? 'Flat not found. Check your block and number.|फ्लैट नहीं मिला। ब्लॉक और नंबर जाँचें।'
        : 'Check the details you entered.|दी गई जानकारी जाँचें।'
    case 'INVALID_STATE_TRANSITION':
      return 'This change is unavailable. Check your latest status.|यह बदलाव उपलब्ध नहीं है। स्थिति फिर जाँचें।'
    case 'IDEMPOTENCY_CONFLICT':
      return 'Request in progress. Please wait.|अनुरोध जारी है। कृपया प्रतीक्षा करें।'
    default:
      return 'Server unavailable. Please retry.|सर्वर उपलब्ध नहीं है। फिर कोशिश करें।'
  }
}

async function initialize(expired: () => void) {
  let base: string
  try {
    base = apiBase(target, __DEV__)
  } catch {
    throw new ApiError('CONFIG')
  }
  const native = Platform.OS !== 'web'
  let id = native ? await SecureStore.getItemAsync('padosi.device') : null
  if (!id) {
    id = randomUUID()
    if (native) await SecureStore.setItemAsync('padosi.device', id)
  }
  const key = 'padosi.session'
  const raw = native ? await SecureStore.getItemAsync(key) : null
  let stored
  try {
    stored = raw ? JSON.parse(raw) : null
  } catch {
    await SecureStore.deleteItemAsync(key)
  }
  const api = createApi({
    base,
    expired,
    uuid: randomUUID,
    device: {
      device_id: id,
      platform: Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web',
      app_version: config.expo.version,
      model: Platform.OS === 'android' ? Platform.constants.Model?.slice(0, 64) : undefined,
    },
    save: async (session) => {
      if (!native) return
      if (session)
        await SecureStore.setItemAsync(key, JSON.stringify({ base, session }), {
          keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        })
      else await SecureStore.deleteItemAsync(key)
    },
  })
  // Never send a persisted token to another environment.
  const restore =
    stored?.base === base &&
    typeof stored.session?.refresh_token === 'string' &&
    typeof stored.session?.rotationKey === 'string'
  if (restore) await api.restore(stored.session)
  return { api, restore }
}

type Challenge = { phone: string; session: string; resendAt: number }
export function useConnection(reset: (r: Route) => void, language: (hi: boolean) => void, screen: Route) {
  const [api, setApi] = useState<Api>()
  const [me, setMe] = useState<Profile>()
  const residency = useResidency(api, me, screen, (owner, memberships) =>
    setMe((prev) => (prev?.id === owner ? { ...prev, memberships } : prev)),
  )
  const [cardId, openCard] = useState<string>()
  const [progress, setProgress] = useState<number>()
  const [otp, challenge] = useState<Challenge>()
  const [place, selectPlace] = useState<Place>()
  const [busy, setBusy] = useState(false),
    lock = useRef(false)
  const [error, report] = useState('')
  const [starting, boot] = useState(configured)
  const [bootError, fail] = useState('')
  const [attempt, retry] = useState(0)
  const [resume, setResume] = useState(false)
  function signOut() {
    setMe(undefined)
    openCard(undefined)
    challenge(undefined)
    selectPlace(undefined)
    setResume(false)
    reset('02')
  }
  function apply(user: Profile) {
    setMe(user)
    language(user.locale === 'hi-IN')
  }
  function enter(user: Profile, newUser = false) {
    apply(user)
    setResume(false)
    challenge(undefined)
    reset(newUser || !user.roles.length ? '03r' : user.active_mode === 'worker' ? 'W09' : '14')
  }
  const open = useRef<ReturnType<typeof initialize> | null>(null)
  useEffect(() => {
    if (!configured) return
    let active = true
    fail('')
    boot(true)
    // Share a single restoration across development StrictMode effect replays.
    const ready = (open.current ??= initialize(signOut))
    ready
      .then(async (result) => {
        if (!active) return
        setApi(result.api)
        if (result.restore) {
          const user = await result.api.me()
          if (active) enter(user)
        }
      })
      .catch((e) => {
        if (!active) return
        open.current = null
        if (e instanceof ApiError && ['TOKEN_INVALID', 'USER_RESTRICTED'].includes(e.code)) {
          report(explain(e))
          retry((x) => x + 1)
        } else fail(explain(e))
      })
      .finally(() => {
        if (active) boot(false)
      })
    return () => {
      active = false
    }
  }, [attempt])
  async function run(job: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    report('')
    try {
      await job()
    } catch (e) {
      report(explain(e))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  async function login(code?: string, hi = false) {
    if (!api) return
    if (code && otp) {
      const fresh = await api.verify(otp.session, code)
      setResume(true)
      challenge(undefined)
      if (fresh) {
        enter(await api.update({ locale: hi ? 'hi-IN' : 'en-IN' }), true)
        return
      }
    }
    enter(await api.me())
  }
  function mode(role: Role) {
    if (!api || !me) return
    return run(async () => {
      const add = !me.roles.includes(role)
      const user = await api.update({ active_mode: role, ...(add ? { add_role: role } : {}) })
      apply(user)
      reset(role === 'worker' ? (add ? 'W04' : 'W09') : currentHome(user) ? '14' : '04')
    })
  }
  const live = api
    ? {
        api,
        me,
        residency,
        cardId,
        openCard,
        setProgress,
        apply,
        run,
        report,
        otp,
        challenge,
        place,
        selectPlace,
        login,
        resume,
        mode,
        reset,
      }
    : null
  return { progress, starting, bootError, retry: () => retry((x) => x + 1), busy, error, report, live, lock }
}
export type Live = NonNullable<ReturnType<typeof useConnection>['live']>
export const SessionContext = createContext<Live | null>(null)
export const useSession = () => useContext(SessionContext)
export const useLive = () => useSession()!
