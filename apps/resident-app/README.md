# Padosi · Lean v1

Static React Native prototype for the [Padosi Figma mobile app](https://www.figma.com/design/0HZDm909yOxVt4kTiMRq1d/Padosi-%E2%80%93-Lean-v1?node-id=5-3). The app has English and Hindi interfaces, a resident experience and an in-app worker mode.

## Run locally

Use Node 24 LTS (24.3 or later) and npm. From the extracted Padosi directory run

```sh
npm ci
npm start
```

Open the Expo QR code with an Expo Go build compatible with SDK 58 on the same Wi-Fi network. For an emulator, start the Android emulator or iOS Simulator and press **a** or **i** in the Expo terminal. For the browser build, use **w** or run `npm run web`. If your device's Expo Go does not support the SDK, `npx expo run:android` or `npx expo run:ios` uses the corresponding local native toolchain. iOS compilation requires macOS and Xcode.

This is a managed Expo project. Local native project files are generated when needed. The dependency lockfile is included. The source ZIP excludes installed dependencies and build outputs.

## Review the prototype

- **All screens** — Tap the Padosi logo on any welcome slide, long-press a bottom tab, or open Profile → Screen index. Filter by name or ID. The index includes 92 routes counting alternate states and permission prompts. Its review header lets you return to the list. The welcome carousel, OTP and loading timers pause when opened directly from the index.
- **Resident** — Get started → Send code → My home is in a colony. Keep the example number. The six-digit code fills automatically. Confirm Shanti Nagar, select a verification method and follow the bottom button. From the pending screen, either open Home or set up the profile and household.
- **Worker** — Choose I work in people’s homes after the demo OTP, then follow the four steps through the trial plan. Profile → Switch to worker mode jumps directly to the dashboard. Me → Switch to resident mode returns to resident Home.
- **Language** — Use EN / हिं on the introduction, index or profile setup, or change language in Settings. The selected language and text size reset on restart.
- **Bill outcomes** — Open the sample maintenance bill and select Google Pay for success, PhonePe for pending or Paytm for failure. Check status leads from pending to success. Retry reopens the payment sheet.
- **Other variants** — Try a short mobile number for the phone error, or use the screen index for rejected ID, OTP error, offline SOS, force update, maintenance, loading and empty states. The worker verification status row also leads to the rejected-ID example.
- **Safety** — SOS, call, payment, upload, authentication, QR and share actions are simulations. They do not reach emergency responders, banks, devices or external services. Use sample data only. No backend, persistent account, system permission prompt or real QR token is attached.

## Source map

| File | Responsibility |
| --- | --- |
| App.tsx | Font setup, screen dispatch, stack, Android back, review index and transient states |
| src/routes.ts | Screen IDs, English and Hindi names, tab destinations and navigation rules |
| src/ui.tsx | Colors, text, inputs, buttons, sheets, cards, safe areas and tab bars |
| src/screens/Onboarding.tsx | Launch, introductions, sign-in, choice of role, verification, consent and permissions |
| src/screens/Community.tsx | Home, notices, feed, status, essentials and notifications |
| src/screens/Account.tsx | Invitations, profile, settings, app states, privacy and help |
| src/screens/Bills.tsx | Bills, UPI sheet, outcomes and receipts |
| src/screens/Complaints.tsx | Complaint creation, community list and progress |
| src/screens/Directory.tsx | Find help, profiles, simulated calls and reviews |
| src/screens/Safety.tsx | Alerts, online and offline SOS previews, contacts |
| src/screens/Household.tsx | Helpers, attendance, pay, vehicles and stickers |
| src/screens/Worker.tsx | Worker onboarding, home, calls, reviews, settings and pass |

See [SCREENS.md](SCREENS.md) for all IDs. Consent RES-11 is part of RES-06 in the design. The two modes share phone and OTP screens before RES-03r. Animation-only frames are represented within their screen, not separate navigation stops. The RWA web portal, internal web console and public website are outside this mobile repo.

## Implementation notes

The UI is built from native components with flexible spacing and scrollable content based on the 360 × 800 frames. Figma was reviewed visually. Plus Jakarta Sans, Hind, Lucide icons, gradients, illustrations and sample copy are approximations. Some Hindi wording and the contents of secondary states were adapted. The design contains different example identities and places across frames. Data here is local and illustrative, and different rows can share one static detail screen. Toggles and editable fields are local to each screen. Nothing is submitted.

Use the shared navigation context to connect future screens. Each feature module currently owns its placeholder data. Replace it with typed services and persistent state when real interactions are ready. Bilingual strings use English and Hindi separated by a vertical bar. The index and navigation tests use the route catalog.

## Checks

```sh
npm test
npx expo export --platform android --platform ios
npx expo export --platform web
```

The tests run strict TypeScript checks and Node tests for coverage of the numbered screens, tab history, repeated actions, transient states and role switches. Expo exports produce application bundles. Installable signed binaries require a separate native build.
