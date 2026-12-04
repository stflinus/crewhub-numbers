# CrewHub phone app (iPhone + Android) — Setup Guide

The app is built with **Expo** (React Native). It uses the **same Supabase project** as the CrewHub
website, so people sign in once and see both scheduling and Numbers. Do the website's SETUP.md first,
including the shared foundation and Numbers migrations, plus step 0 below. Do not add a second
Supabase URL. An empty database is not a Numbers data migration: existing employee codes and salesman
tokens have to be linked explicitly.

You'll need: Node.js 20+, this `app` folder, a free Expo account (https://expo.dev, use a company email),
an **Apple Developer account** ($99/year) for iPhone and a **Google Play developer account** ($25 once) for Android.
No Mac is needed — Expo builds the iPhone app in the cloud.

---

## 0. Add the Help Desk to the database (once)

Supabase → SQL Editor → paste `supabase/migrations/20261125000001_help_desk.sql` → **Run**.
This adds tickets, replies, and phone push tokens. Then redeploy the scheduled function so phones get pushes:

```
npx supabase functions deploy scheduled --no-verify-jwt
```

## 1. Fill in the app settings

1. In the `app` folder, copy `.env.example` to `.env` and fill in the same **Project URL** and **anon public**
   key the website uses, plus the website address:
   ```
   EXPO_PUBLIC_SUPABASE_URL=https://xxxxxxxx.supabase.co
   EXPO_PUBLIC_SUPABASE_ANON_KEY=eyJ...
   EXPO_PUBLIC_WEB_URL=https://crew.yourcompany.com
   ```
2. In `app.json`, change `com.yourcompany.crewhub` (twice: `ios.bundleIdentifier` and `android.package`)
   to your company's reversed domain, e.g. `com.acmesales.crewhub`. **Pick this once — it can't change after
   the app is in the stores.**

## 2. Try it on your phone

```
cd app
npm install
npx expo start
```
Install **Expo Go** from the App Store / Play Store and scan the QR code. Everything works in Expo Go
**except push notifications** (Apple/Google require a real build for those — step 3).

## 3. Make real builds

```
npx eas-cli@latest login
npx eas-cli@latest init            (links the app to your Expo account and fills in the projectId)
npx eas-cli@latest build --profile preview --platform android    (an .apk you can install directly to test)
npx eas-cli@latest build --profile production --platform ios     (asks you to sign in to Apple)
npx eas-cli@latest build --profile production --platform android
```

**Push notifications:**
- iPhone: EAS sets up the Apple push key for you during the first iOS build (say yes when asked).
- Android: create a free Firebase project, add an Android app with the same package name, download
  `google-services.json` into the `app` folder, add `"googleServicesFile": "./google-services.json"` under
  `android` in `app.json`, and upload the FCM V1 service account key in expo.dev → your project →
  Credentials. (Expo's guide: https://docs.expo.dev/push-notifications/fcm-credentials/)

## 4. Publish to the stores

```
npx eas-cli@latest submit --platform ios
npx eas-cli@latest submit --platform android
```
Apple asks for screenshots, a privacy policy URL and a demo login for their reviewer — create a test
**Rep** account in People for that. Since the app is only for employees, you can also skip the public
stores: use **TestFlight** (iPhone) and an **internal testing track** (Android), or Apple Business Manager.

## Updating later

Small changes (screens, wording): `npx eas-cli@latest update --branch production` sends them to phones
without a store review. Changes to app.json, icons or native packages need a new build (step 3).

---

## What's in the app

| Screen | Who | What |
|---|---|---|
| Home | Everyone | Upcoming trips, this week's events, your time off, counts of notifications / tickets / requests to review |
| Calendar | Everyone | Month agenda of trips, events and who's off; filter by team |
| Travel | Everyone but Call Center | Upcoming / needs info / flights / past; trip page with venue & hotel (tap to map or call), flights, who's going, documents |
| Help Desk | Everyone | Send a ticket (same categories as the old help desk), follow replies. Admins: full queue with filters and search, status, priority, assign, internal notes |
| Pay | Everyone | Your paystubs; Deals Paid for team leads; all paystubs for admins |
| Time Off | Everyone | Request and cancel; admins approve or deny; trip overlaps flagged |
| Notifications | Everyone | Tap to jump to the trip, ticket, etc. Also sent as push notifications |
| Account | Everyone | Password, push on/off, sign out |

People, Teams, paystub uploads, trip editing, Activity and Errors stay on the website (links under **More**)
— they're desk jobs that work better on a big screen.

Security is the same as the website: every rule lives in the database, documents are fetched with the
person's own login each time (no shareable links) and opened from the phone's private cache, and signing
out removes the phone from push notifications.
