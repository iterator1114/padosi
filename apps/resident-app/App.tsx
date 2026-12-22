import React, { useState, useEffect, useRef } from 'react'
import { BackHandler, View, Animated, Keyboard, ScrollView } from 'react-native'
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
  const go = (next: Route) => {
    Keyboard.dismiss()
    show('')
    set((history) => (history.at(-1) === 'index' ? [...history, next] : navigate(history, next)))
  }
  const back = () => {
    Keyboard.dismiss()
    show('')
    set((h) => (h.length > 1 ? h.slice(0, -1) : ['01b']))
  }
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (stack.length === 1 && ['01b', '14', 'W09'].includes(id)) return false
      back()
      return true
    })
    return () => sub.remove()
  }, [stack])
  const toast = (msg = 'Preview only · No action sent|केवल डेमो · कुछ नहीं भेजा गया') => {
    if (timer.current) clearTimeout(timer.current)
    show(msg)
    timer.current = setTimeout(() => show(''), 1800)
  }
  if (!loaded && !error) return null
  return (
    <SafeAreaProvider>
      <Context.Provider
        value={{ id, go, back, hi, lang, t: (v) => translate(v, hi), toast, size, setSize, preview }}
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
          <Enter key={id} />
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
