import { createContext, useContext, useState, ReactNode } from 'react'
import {
  Text,
  View,
  ScrollView,
  TextInput,
  Pressable,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  StyleProp,
  ViewStyle,
  Switch,
  useWindowDimensions,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { LinearGradient } from 'expo-linear-gradient'
import {
  ArrowLeft,
  ChevronRight,
  Check,
  House,
  Megaphone,
  Wrench,
  CreditCard,
  UserRound,
  Phone,
  Shield,
  CheckCircle2,
  type LucideIcon,
} from 'lucide-react-native'
import { Route, worker, resident, screens } from './routes'
export const c = {
  bg: '#f7f7fa',
  white: '#fff',
  ink: '#191923',
  muted: '#565767',
  line: '#dfdfe6',
  soft: '#e9e9f0',
  brand: '#3932a7',
  purple: '#29247e',
  lilac: '#eeedfb',
  gold: '#f8b856',
  amber: '#87500d',
  cream: '#fff4e2',
  red: '#c62b27',
  rose: '#fdeceb',
  green: '#28743c',
  mint: '#e8f5ec',
}
export type Action = Route | (() => void)
export type Nav = {
  id: Route
  go: (id: Route) => void
  back: () => void
  hi: boolean
  lang: (hi: boolean) => void
  t: (s: string) => string
  toast: (s?: string) => void
  size: number
  setSize: (n: number) => void
  preview: boolean
}
export const Context = createContext<Nav>(null!)
export const useApp = () => useContext(Context)
export const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  grow: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  card: {
    borderRadius: 17,
    padding: 16,
    backgroundColor: 'white',
    gap: 12,
    borderWidth: 1,
    borderColor: c.line,
  },
  shadow: {
    shadowColor: '#111124',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.08,
    shadowRadius: 10,
    elevation: 3,
  },
  input: {
    minHeight: 54,
    borderWidth: 1,
    borderColor: c.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    backgroundColor: c.white,
    color: c.ink,
  },
  bottom: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    gap: 8,
    borderTopWidth: 1,
    borderColor: c.line,
    backgroundColor: c.white,
  },
  badge: { paddingVertical: 5, paddingHorizontal: 10, borderRadius: 30, alignSelf: 'flex-start' },
})
export const s = styles
type Props = { children?: ReactNode; style?: StyleProp<ViewStyle> }
export function Txt({
  children,
  size = 15,
  bold = false,
  color = c.ink,
  center = false,
  flex = false,
  lines,
}: {
  children: ReactNode
  size?: number
  bold?: boolean
  color?: string
  center?: boolean
  flex?: boolean
  lines?: number
}) {
  const a = useApp()
  const value = typeof children === 'string' ? a.t(children) : children
  const devanagari = /[ऀ-ॿ]/.test(String(value))
  const px = Math.round(size * a.size)
  return (
    <Text
      numberOfLines={lines}
      style={{
        color,
        fontFamily: devanagari ? (bold ? 'HindBold' : 'Hind') : bold ? 'JakartaBold' : 'Jakarta',
        fontSize: px,
        lineHeight: Math.ceil(px * (devanagari ? 1.55 : 1.44)),
        textAlign: center ? 'center' : 'left',
        flex: flex ? 1 : undefined,
        flexShrink: 1,
      }}
    >
      {value}
    </Text>
  )
}
export const Sub = ({ children, center = false }: { children: ReactNode; center?: boolean }) => (
  <Txt size={13} center={center} color={c.muted}>
    {children}
  </Txt>
)
export const H = ({ children }: { children: ReactNode }) => (
  <Txt bold size={18}>
    {children}
  </Txt>
)
export const Row = ({ children, style }: Props) => <View style={[s.row, style]}>{children}</View>
export const Stack = ({ children, style }: Props) => <View style={[{ gap: 12 }, style]}>{children}</View>
export const Line = () => <View style={{ height: 1, backgroundColor: c.line }} />
export const Space = () => <View style={{ flexGrow: 1 }} />
export function Tap({
  children,
  on,
  style,
  label,
  long,
  testID,
}: { on?: Action; label?: string; long?: () => void; testID?: string } & Props) {
  const { go, t } = useApp()
  if (!on && !long) return <View style={style}>{children}</View>
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label ? t(label) : undefined}
      onLongPress={long}
      onPress={typeof on === 'string' ? () => go(on) : on}
      style={({ pressed }) => [style, pressed && { opacity: 0.72, transform: [{ scale: 0.985 }] }]}
    >
      {children}
    </Pressable>
  )
}
export function Card({
  children,
  on,
  style,
  tone = c.white,
  selected = false,
  raised = false,
}: { on?: Action; tone?: string; selected?: boolean; raised?: boolean } & Props) {
  return (
    <Tap
      on={on}
      style={[
        s.card,
        { backgroundColor: selected ? c.lilac : tone },
        selected && { borderColor: c.brand, borderWidth: 1.5 },
        raised && [s.shadow, { borderWidth: 0 }],
        style,
      ]}
    >
      {children}
    </Tap>
  )
}
export function Btn({
  label,
  on,
  kind = 'primary',
  icon: Icon,
  style,
  small = false,
  disabled = false,
}: {
  label: string
  on: Action
  kind?: 'primary' | 'outline' | 'danger' | 'link' | 'white'
  icon?: LucideIcon
  style?: StyleProp<ViewStyle>
  small?: boolean
  disabled?: boolean
}) {
  const fill = kind === 'primary' || kind === 'danger'
  const color = fill ? 'white' : c.purple
  return (
    <Tap
      on={disabled ? undefined : on}
      label={label}
      style={[
        s.row,
        s.center,
        {
          opacity: disabled ? 0.45 : 1,
          borderRadius: small ? 24 : 12,
          minHeight: small ? 39 : kind === 'link' ? 42 : 52,
          paddingVertical: 9,
          paddingHorizontal: small ? 11 : 16,
          backgroundColor: fill
            ? kind === 'danger'
              ? c.red
              : c.brand
            : kind === 'link'
              ? 'transparent'
              : 'white',
          borderWidth: kind === 'outline' ? 1 : 0,
          borderColor: '#a6a6b6',
        },
        style,
      ]}
    >
      {Icon && <Icon color={color} size={17} />}
      <Txt bold size={small ? 13 : 15} color={color} center>
        {label}
      </Txt>
    </Tap>
  )
}
export const Link = ({ label, on }: { label: string; on: Action }) => (
  <Tap on={on} style={{ minHeight: 32, justifyContent: 'center' }}>
    <Txt size={14} color={c.brand} bold>
      {label}
    </Txt>
  </Tap>
)
export function Badge({
  text,
  bg = c.lilac,
  color = c.purple,
}: {
  text: string
  bg?: string
  color?: string
}) {
  return (
    <View style={[s.badge, { backgroundColor: bg }]}>
      <Txt bold size={12} color={color}>
        {text}
      </Txt>
    </View>
  )
}
export function Avatar({
  name,
  bg = c.lilac,
  color = c.brand,
  size = 42,
}: {
  name: string
  bg?: string
  color?: string
  size?: number
}) {
  return (
    <View style={[s.center, { height: size, width: size, borderRadius: size, backgroundColor: bg }]}>
      <Txt size={size >= 40 ? 14 : 11} color={color} bold>
        {name}
      </Txt>
    </View>
  )
}
export function Tile({
  icon: Icon,
  bg = c.lilac,
  color = c.brand,
  size = 42,
  round = false,
}: {
  icon: LucideIcon
  bg?: string
  color?: string
  size?: number
  round?: boolean
}) {
  return (
    <View
      style={[
        s.center,
        { backgroundColor: bg, height: size, width: size, borderRadius: round ? size : size * 0.32 },
      ]}
    >
      <Icon color={color} size={Math.min(size * 0.5, 34)} strokeWidth={1.8} />
    </View>
  )
}
export function Item({
  title,
  sub,
  icon: Icon,
  on,
  avatar,
  end,
  bg,
  color,
}: {
  title: string
  sub?: string
  icon?: LucideIcon
  on?: Action
  avatar?: string
  end?: ReactNode
  bg?: string
  color?: string
}) {
  return (
    <Tap on={on} style={[s.row, { minHeight: 44 }]}>
      {Icon ? (
        <Tile icon={Icon} bg={bg} color={color} />
      ) : avatar ? (
        <Avatar name={avatar} bg={bg} color={color} />
      ) : null}
      <Stack style={{ flex: 1, gap: 3 }}>
        <Txt bold size={15}>
          {title}
        </Txt>
        {sub && <Sub>{sub}</Sub>}
      </Stack>
      {end ?? (on ? <ChevronRight size={18} color={c.muted} /> : null)}
    </Tap>
  )
}
export function Field({
  label,
  value,
  placeholder,
  multi = false,
  change,
  numeric = false,
  error = false,
  limit,
  controlled = false,
}: {
  label?: string
  value?: string
  placeholder?: string
  multi?: boolean
  change?: (v: string) => void
  numeric?: boolean
  error?: boolean
  limit?: number
  controlled?: boolean
}) {
  const { t, hi } = useApp()
  return (
    <Stack style={{ gap: 7 }}>
      {label && (
        <Txt size={14} bold>
          {label}
        </Txt>
      )}
      <TextInput
        accessibilityLabel={t(label || placeholder || 'Input')}
        maxLength={limit}
        value={controlled ? value : undefined}
        defaultValue={controlled ? undefined : value ? t(value) : undefined}
        onChangeText={change}
        placeholder={t(placeholder || '')}
        placeholderTextColor={c.muted}
        keyboardType={numeric ? 'phone-pad' : 'default'}
        multiline={multi}
        style={[
          s.input,
          { fontSize: 15, fontFamily: hi ? 'Hind' : 'Jakarta', borderColor: error ? c.red : c.line },
          multi && { minHeight: 105, paddingTop: 13, textAlignVertical: 'top' },
        ]}
      />
    </Stack>
  )
}
export function Chips({
  items,
  initial = 0,
  change,
  active,
  multi = false,
  additional = [],
}: {
  items: string[]
  initial?: number
  change?: (i: number) => void
  active?: number
  multi?: boolean
  additional?: number[]
}) {
  const [vals, set] = useState([initial, ...additional])
  return (
    <Row style={{ gap: 8, flexWrap: 'wrap' }}>
      {items.map((x, i) => {
        const yes = active === undefined ? vals.includes(i) : active === i
        return (
          <Tap
            key={x}
            on={() => {
              set(multi ? (yes ? vals.filter((v) => v !== i) : [...vals, i]) : [i])
              change?.(i)
            }}
            style={[
              s.row,
              s.center,
              {
                gap: 4,
                borderRadius: 32,
                borderWidth: 1,
                borderColor: yes ? c.brand : c.line,
                backgroundColor: yes ? c.brand : 'white',
                paddingHorizontal: 13,
                paddingVertical: 10,
                minHeight: 42,
              },
            ]}
          >
            {yes && multi && <Check color="white" size={15} />}
            <Txt size={13} bold color={yes ? 'white' : c.ink}>
              {x}
            </Txt>
          </Tap>
        )
      })}
    </Row>
  )
}
export function Seg({
  items,
  active,
  change,
}: {
  items: string[]
  active: number
  change: (i: number) => void
}) {
  return (
    <Row style={{ backgroundColor: c.soft, padding: 4, borderRadius: 13, gap: 3 }}>
      {items.map((x, i) => (
        <Tap
          on={() => change(i)}
          key={x}
          style={[
            s.grow,
            s.center,
            {
              paddingHorizontal: 5,
              paddingVertical: 9,
              minHeight: 36,
              borderRadius: 10,
              backgroundColor: i === active ? 'white' : 'transparent',
            },
          ]}
        >
          <Txt size={13} center bold color={active === i ? c.purple : c.muted}>
            {x}
          </Txt>
        </Tap>
      ))}
    </Row>
  )
}
export function Lang() {
  const { hi, lang } = useApp()
  return (
    <View style={{ width: 100 }}>
      <Seg items={['EN', 'हिं']} active={Number(hi)} change={(i) => lang(!!i)} />
    </View>
  )
}
export function Tick({
  label,
  initial = true,
  change,
}: {
  label: string
  initial?: boolean
  change?: (value: boolean) => void
}) {
  const [yes, set] = useState(initial)
  return (
    <Tap
      on={() => {
        set(!yes)
        change?.(!yes)
      }}
      style={s.row}
    >
      <View
        style={[
          s.center,
          {
            width: 23,
            height: 23,
            borderRadius: 5,
            borderWidth: 1,
            borderColor: c.brand,
            backgroundColor: yes ? c.brand : 'white',
          },
        ]}
      >
        {yes && <Check color="white" size={16} />}
      </View>
      <Txt flex size={14}>
        {label}
      </Txt>
    </Tap>
  )
}
export function Toggle({ label, initial = true, sub }: { label: string; initial?: boolean; sub?: string }) {
  const [on, set] = useState(initial)
  const { t } = useApp()
  return (
    <Item
      title={label}
      sub={sub}
      end={
        <Switch
          accessibilityLabel={t(label)}
          value={on}
          trackColor={{ true: c.brand, false: '#a5a5b6' }}
          thumbColor="white"
          onValueChange={set}
        />
      }
    />
  )
}
export function Progress({ fraction, color = c.brand }: { fraction: number; color?: string }) {
  return (
    <View style={{ height: 7, borderRadius: 7, backgroundColor: c.soft, overflow: 'hidden' }}>
      <View
        style={{
          height: 7,
          width: (fraction * 100 + '%') as `${number}%`,
          backgroundColor: color,
          borderRadius: 7,
        }}
      />
    </View>
  )
}
export function Note({
  text,
  bg = c.lilac,
  color = c.purple,
  icon: Icon,
}: {
  text: string
  bg?: string
  color?: string
  icon?: LucideIcon
}) {
  return (
    <Row style={{ backgroundColor: bg, borderRadius: 14, padding: 14 }}>
      {Icon && <Icon size={20} color={color} />}
      <Txt flex size={14} color={color}>
        {text}
      </Txt>
    </Row>
  )
}
export function Hero({ children, style }: Props) {
  return (
    <LinearGradient
      colors={['#211e70', '#3932a7', '#5147c5', '#ab7f9b']}
      locations={[0, 0.52, 0.8, 1]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[{ borderRadius: 20, padding: 20, gap: 13 }, style]}
    >
      {children}
    </LinearGradient>
  )
}
export function Back() {
  const { back } = useApp()
  return (
    <Tap on={back} label="Back|वापस" style={[s.center, { minWidth: 37, minHeight: 42, marginLeft: -7 }]}>
      <ArrowLeft size={21} color={c.ink} />
    </Tap>
  )
}
export function Tabs({ active }: { active: number }) {
  const { id, go } = useApp(),
    isW = id.startsWith('W')
  const icons = isW
    ? [House, Phone, CheckCircle2, Shield, UserRound]
    : [House, Megaphone, Wrench, CreditCard, UserRound]
  const labels = isW
    ? ['Home|होम', 'Calls|कॉल', 'Reviews|समीक्षा', 'Pass|पास', 'Me|मैं']
    : ['Home|होम', 'Notice|नोटिस', 'Workers|कारीगर', 'Bills|बिल', 'Profile|प्रोफ़ाइल']
  return (
    <Row
      style={{ backgroundColor: 'white', borderTopWidth: 1, borderColor: c.line, paddingVertical: 8, gap: 0 }}
    >
      {icons.map((Icon, i) => {
        const color = active === i ? c.brand : c.muted
        return (
          <Tap
            key={i}
            label={labels[i]}
            on={(isW ? worker : resident)[i]}
            long={() => go('index')}
            style={[s.grow, s.center, { minHeight: 54, gap: 3 }]}
          >
            <View
              style={[
                s.center,
                {
                  width: 54,
                  height: 30,
                  borderRadius: 24,
                  backgroundColor: active === i ? c.lilac : 'transparent',
                },
              ]}
            >
              <Icon size={22} strokeWidth={1.8} color={color} />
            </View>
            <Txt size={11} color={color} bold={active === i} center>
              {labels[i]}
            </Txt>
          </Tap>
        )
      })}
    </Row>
  )
}
type PageProps = Props & {
  title?: string | true
  tab?: number
  footer?: ReactNode
  right?: ReactNode
  hideBack?: boolean
  float?: ReactNode
  banner?: ReactNode
  step?: number
  total?: number
  bg?: string
}
export function Page({
  title,
  tab,
  footer,
  children,
  right,
  hideBack = false,
  float,
  banner,
  step,
  total = 3,
  style,
  bg = c.bg,
}: PageProps) {
  const { id, go, t } = useApp()
  const { height } = useWindowDimensions()
  return (
    <SafeAreaView
      testID={'screen-' + id}
      style={{ flex: 1, backgroundColor: tab != null || footer ? 'white' : bg }}
      edges={['top', 'bottom', 'left', 'right']}
    >
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: bg }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {(title || step || right) && (
          <Row style={{ paddingHorizontal: 20, paddingVertical: 5, minHeight: 58 }}>
            {!hideBack && <Back />}
            {step ? (
              <>
                <Row style={{ flex: 1, gap: 4 }}>
                  {Array.from({ length: total }, (_, i) => (
                    <View
                      key={i}
                      style={{
                        height: 5,
                        borderRadius: 4,
                        flex: 1,
                        backgroundColor: i < step ? c.brand : c.soft,
                      }}
                    />
                  ))}
                </Row>
                <Sub>
                  {step}
                  {t(' of | / ')}
                  {total}
                </Sub>
              </>
            ) : (
              <Tap on={undefined} long={() => go('index')} style={s.grow}>
                <Txt size={hideBack ? 22 : 18} bold>
                  {title === true ? screens[id] : title}
                </Txt>
              </Tap>
            )}
            {right}
          </Row>
        )}
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ flexGrow: 1 }}
          showsVerticalScrollIndicator={false}
        >
          {banner}
          <Stack
            style={[
              {
                paddingHorizontal: 20,
                paddingTop: banner ? 16 : title ? 9 : 20,
                paddingBottom: 24,
                gap: 16,
                flexGrow: 1,
              },
              style,
            ]}
          >
            {children}
          </Stack>
          {height < 510 && footer ? <View style={s.bottom}>{footer}</View> : null}
        </ScrollView>
        {float}
        {height >= 510 && footer ? <View style={s.bottom}>{footer}</View> : null}
        {tab != null && <Tabs active={tab} />}
      </KeyboardAvoidingView>
    </SafeAreaView>
  )
}
export function Sheet({ children, background }: Props & { background: ReactNode }) {
  const { back } = useApp()
  return (
    <View style={s.grow}>
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={s.grow}
      >
        {background}
      </View>
      <View style={[StyleSheet.absoluteFill, { justifyContent: 'flex-end', backgroundColor: '#17163080' }]}>
        <Tap on={back} label="Close|बंद करें" style={s.grow} />
        <SafeAreaView
          edges={['bottom']}
          style={{
            maxHeight: '90%',
            backgroundColor: 'white',
            borderTopLeftRadius: 26,
            borderTopRightRadius: 26,
          }}
        >
          <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }}>
            <View
              style={{ height: 5, width: 45, alignSelf: 'center', backgroundColor: c.line, borderRadius: 10 }}
            />
            {children}
          </ScrollView>
        </SafeAreaView>
      </View>
    </View>
  )
}
