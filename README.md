# crewhub-numbers

CrewHub numbers module for sales tracking, reporting, commissions, expenses, and payroll approvals.

Minimal Expo app using Expo Router, React Native, and TypeScript. The project files were written by hand. It was not generated from a prebuilt Expo template.

## Requirements

- Node.js `^22.13.0`, `^24.3.0`, or `^26.0.0` (Expo SDK 58)
- npm
- [Expo Go](https://expo.dev/go) on a phone, or an Android emulator / iOS simulator

## Setup

Install dependencies:

```sh
npm install
```

Start the development server:

```sh
npm start
```

From the Expo CLI, open the project in Expo Go, an Android emulator, or an iOS simulator.

Type-check the project:

```sh
npm run typecheck
```

## Versions

These are the Expo SDK 58 versions this app uses:

| Package | Requested range |
| --- | --- |
| expo | ~58.1.0 |
| react | 19.3.0 |
| react-native | 0.88.1 |
| expo-router | ~58.0.32 |
| typescript | ~6.0.3 |

`expo` is `~58.1.0`, the range Expo’s SDK 58 catalog publishes. `npx expo install --check` passes with this pin.

`expo-constants`, `expo-linking`, `expo-status-bar`, `react-native-safe-area-context`, and `react-native-screens` use the versions Expo SDK 58 lists as compatible. `@types/react` is `~19.3.3`, matching React 19.3 and React Native’s `@types/react` peer range (`^19.1.1`).

`react-dom` is pinned to `19.3.0`, the version bundled with Expo SDK 58. Expo Router depends on Radix packages that require `react-dom`. Leaving it unpinned installs `react-dom@19.3.1`, which asks for React `^19.3.1` and conflicts with React `19.3.0`.

## Product decisions

- Access: `supabase/permissions.md`
- Receipts: `supabase/receipts.md`
- Pay, manifests, and reporting: `docs/business-rules.md`
