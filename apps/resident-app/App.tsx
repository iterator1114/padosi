import { useConnection, SessionContext, useSession, configured } from './src/api/session'
import { vouchId } from './src/api/client'
import { ConnectedScreen } from './src/screens/Connected'
import React, { useState, useEffect, useRef } from 'react'
import { ActivityIndicator, Linking, BackHandler, View, Animated, Keyboard, ScrollView } from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { StatusBar } from 'expo-status-bar'
import { useFonts } from 'expo-font'
import { PlusJakartaSans_700Bold } from '@expo-google-fonts/plus-jakarta-sans/700Bold'
import { PlusJakartaSans_400Regular } from '@expo-google-fonts/plus-jakarta-sans/400Regular'
import { Hind_400Regular } from '@expo-google-fonts/hind/400Regular'
import { Hind_600SemiBold } from '@expo-google-fonts/hind/600SemiBold'
import { Context, useApp, c, s, Tap, Txt, Row, Lang, Field, Sub, Line, Btn, Back } from './src/ui'
import { ids, Route, screens, navigate, code, translate } from './src/routes'
import Onboarding from './src/screens/Onboarding'
import Community from './src/screens/Community'
import Account from './src/screens/Account'
import Bills from './src/screens/Bills'
import Complaints from './src/screens/Complaints'
import Directory from './src/screens/Directory'
import Safety from './src/screens/Safety'
import Household from './src/screens/Household'
import Worker from './src/screens/Worker'

function Index() {
  const { go, hi } = useApp()
  const [q, set] = useState('')
  return (
    <SafeAreaView style={[s.grow, { paddingHorizontal: 20, gap: 12 }]} testID="screen-index">
      <Row>
        <Back />
        <Txt size={19} bold flex>
          {screens.index}
        </Txt>
        <Lang />
      </Row>
      <Field placeholder="Search by ID or name|नाम या नंबर खोजें" change={set} />
      <Row>
        <Btn style={s.grow} small label="Resident|निवासी" on="14" />
        <Btn style={s.grow} small label="Worker|कारीगर" on="W09" />
      </Row>
      <Sub>
        Prototype only. No messages, payments or emergency alerts are sent.|यह सिर्फ़ डेमो है। कोई संदेश, भुगतान या
        अलर्ट नहीं भेजा जाएगा।
      </Sub>
      <ScrollView keyboardShouldPersistTaps="handled">
        {ids
          .filter((k) =>
            (code(k) + ' ' + k + ' ' + screens[k]).toLowerCase().includes(q.trim().toLowerCase()),
          )
          .map((k) => (
            <React.Fragment key={k}>
              <Tap testID={'open-' + k} on={() => go(k)} style={{ paddingVertical: 12 }}>
                <Row>
                  <View style={{ width: 105 }}>
                    <Txt size={12} color={c.brand} bold>
                      {code(k)}
                    </Txt>
                  </View>
                  <Txt flex bold>
                    {translate(screens[k], hi)}
                  </Txt>
                </Row>
              </Tap>
              <Line />
            </React.Fragment>
          ))}
      </ScrollView>
    </SafeAreaView>
  )
}
function Screen() {
  const { id } = useApp()
  const live = useSession()
  if (
    live &&
    !id.startsWith('01') &&
    (!live.me ||
      !live.me.roles.length ||
      ['04', '05', '06', '07', '08', '09', '10', '21', '12', 'W04', 'devices'].includes(id))
  )
    return <ConnectedScreen />
  if (id === 'index') return <Index />
  if (id.startsWith('W')) return <Worker />
  if (['location', 'notifications', 'contacts'].includes(id)) return <Onboarding />
  const n = parseInt(id)
  if (n <= 13) return <Onboarding />
  if (n <= 21) return <Community />
  if (n <= 27 || n === 46 || n === 47 || n === 55) return <Account />
  if (n <= 31) return <Bills />
  if (n <= 34) return <Complaints />
  if (n <= 39) return <Directory />
  if (n <= 45) return <Safety />
  return <Household />
}
function Enter() {
  const { id, go, preview } = useApp()
  useEffect(() => {
    const after: Partial<Record<Route, Route>> = {
      '36-loading': '36',
      '14-loading': '14',
      '28-loading': '28',
      '17-refresh': '17-new',
      '28-refresh': '28-new',
    }
    const target = after[id]
    if (!preview && target) {
      const handle = setTimeout(() => go(target), 1100)
      return () => clearTimeout(handle)
    }
  }, [id, preview])
  const progress = useRef(new Animated.Value(0)).current
  useEffect(() => {
    const animation = Animated.timing(progress, { toValue: 1, duration: 250, useNativeDriver: true })
    animation.start()
    return () => animation.stop()
  }, [progress])
  return (
    <Animated.View
      style={{
        flex: 1,
        opacity: progress,
        transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }],
      }}
    >
      <Screen />
    </Animated.View>
  )
}
export default function App() {
  const [loaded, error] = useFonts({
    Jakarta: PlusJakartaSans_400Regular,
    JakartaBold: PlusJakartaSans_700Bold,
    Hind: Hind_400Regular,
    HindBold: Hind_600SemiBold,
  })
  const [stack, set] = useState<Route[]>(['01a']),
    [hi, lang] = useState(false),
    [size, setSize] = useState(1)
  const [message, show] = useState(''),
    timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const id = stack[stack.length - 1],
    preview = stack[stack.length - 2] === 'index'
  const reset = (next: Route) => {
    Keyboard.dismiss()
    show('')
    set([next])
  }
  const connection = useConnection(reset, lang, id)
  const { live } = connection
  const [link, setLink] = useState<string>()
  useEffect(() => {
    if (!configured) return
    let mounted = true
    const handle = (url: string | null | undefined) => {
      const target = url && vouchId(url)
      if (mounted && target) setLink(target)
    }
    void Linking.getInitialURL()
      .then(handle)
      .catch(() => {})
    const sub = Linking.addEventListener('url', (e) => handle(e.url))
    return () => {
      mounted = false
      sub.remove()
    }
  }, [])
  useEffect(() => {
    if (!link || !live?.me?.roles.includes('resident') || live.me.active_mode === 'worker' || connection.busy)
      return
    live.openCard(link)
    reset('21')
    setLink(undefined)
  }, [link, live?.me, connection.busy])
  const changeLanguage = (hi: boolean) => {
    if (!live?.me) {
      lang(hi)
      return
    }
    void live.run(async () => live.apply(await live.api.update({ locale: hi ? 'hi-IN' : 'en-IN' })))
  }
  const go = (next: Route) => {
    if (configured && next === 'index') return
    connection.report('')
    Keyboard.dismiss()
    show('')
    set((history) => (history.at(-1) === 'index' ? [...history, next] : navigate(history, next)))
  }
  const back = () => {
    if (connection.lock.current || live?.resume) return
    connection.report('')
    if (stack.length === 1 && live?.me) {
      if (live.me.roles.length) reset(live.me.active_mode === 'worker' ? 'W09' : '14')
      return
    }
    Keyboard.dismiss()
    show('')
    set((h) => (h.length > 1 ? h.slice(0, -1) : ['01b']))
  }
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (connection.lock.current) return true
      if (stack.length === 1 && ['01b', '14', 'W09', '03r'].includes(id)) return false
      back()
      return true
    })
    return () => sub.remove()
  }, [stack, live?.me, live?.resume])
  const toast = (msg = 'Preview only · No action sent|केवल डेमो · कुछ नहीं भेजा गया') => {
    if (timer.current) clearTimeout(timer.current)
    show(msg)
    timer.current = setTimeout(() => show(''), 1800)
  }
  if (!loaded && !error) return null
  return (
    <SafeAreaProvider>
      <Context.Provider
        value={{
          id,
          go,
          back,
          hi,
          lang: changeLanguage,
          t: (v) => translate(v, hi),
          toast,
          size,
          setSize,
          preview,
        }}
      >
        <StatusBar style={!preview && ['01a', '44', '44-offline', '38b'].includes(id) ? 'light' : 'dark'} />
        <View style={{ flex: 1, width: '100%', maxWidth: 570, alignSelf: 'center', backgroundColor: c.bg }}>
          {preview && (
            <SafeAreaView edges={['top']} style={{ backgroundColor: c.lilac }}>
              <Row style={{ justifyContent: 'space-between', paddingHorizontal: 12 }}>
                <Btn label="← Index|← सूची" kind="link" on={back} />
                <Sub>{code(id)}</Sub>
                <Lang />
              </Row>
            </SafeAreaView>
          )}
          <SessionContext.Provider value={live}>
            {connection.starting || connection.bootError ? (
              <SafeAreaView style={[s.grow, s.center, { padding: 24, gap: 16 }]}>
                {connection.bootError ? (
                  <>
                    <Txt center>{connection.bootError}</Txt>
                    <Btn label="Retry|फिर प्रयास करें" on={connection.retry} />
                  </>
                ) : (
                  <ActivityIndicator color={c.brand} />
                )}
              </SafeAreaView>
            ) : (
              <Enter key={id} />
            )}
            {!!connection.error && (
              <SafeAreaView edges={['bottom']} style={{ backgroundColor: c.rose }}>
                <Tap on={() => connection.report('')} style={{ padding: 12 }}>
                  <Row>
                    <Txt flex size={14} color={c.red}>
                      {connection.error}
                    </Txt>
                    <Txt color={c.red}>×</Txt>
                  </Row>
                </Tap>
              </SafeAreaView>
            )}
            {connection.busy && (
              <View
                accessibilityViewIsModal
                style={[
                  s.center,
                  {
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    bottom: 0,
                    right: 0,
                    backgroundColor: '#ffffff99',
                  },
                ]}
              >
                <ActivityIndicator size="large" color={c.brand} />
                {connection.progress != null && (
                  <Txt bold>
                    {connection.progress === 100
                      ? 'Submitting document…|दस्तावेज़ भेज रहे हैं…'
                      : `Uploading ${connection.progress}%|अपलोड ${connection.progress}%`}
                  </Txt>
                )}
              </View>
            )}
          </SessionContext.Provider>
          {message !== '' && (
            <View
              pointerEvents="none"
              accessibilityLiveRegion="polite"
              style={{
                position: 'absolute',
                bottom: 100,
                alignSelf: 'center',
                backgroundColor: c.ink,
                borderRadius: 16,
                padding: 15,
                maxWidth: '90%',
              }}
            >
              <Txt size={14} center color="white">
                {message}
              </Txt>
            </View>
          )}
        </View>
      </Context.Provider>
    </SafeAreaProvider>
  )
}
