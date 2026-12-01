# Using your Feiqiao subscription on iPhone

[简体中文](iphone.md) | English

Feiqiao is a desktop app (macOS / Windows) for now. On iPhone, install the free and open-source **Hiddify** and import **the same subscription link** you use on your computer.

## Step 1: Install Hiddify

Hiddify is on the App Store in most regions: <https://apps.apple.com/us/app/hiddify-proxy-vpn/id6596777532>

If it doesn't show up in your region's App Store (for example mainland China), use an Apple ID from another region:

1. Create one at <https://account.apple.com> → set **Country/Region to United States**, use an email that has never been used for an Apple ID, and choose **None** as the payment method.
2. On iPhone, open **App Store** → tap your avatar → scroll down → **Sign Out**, then sign in with the new Apple ID.
   > ⚠️ **Only sign out of the App Store — do not sign out of iCloud**, or your photos and contacts will stop syncing.
3. Search for **Hiddify** and tap **Get**.
4. You can switch the App Store back to your own Apple ID afterwards; Hiddify keeps working.

## Step 2: Import the subscription and connect

1. Send the subscription link you use in Feiqiao (the URL you pasted when importing it) to your iPhone and copy it.
2. Open Hiddify. On first launch it asks for your **region** — pick yours (choose **China** to keep Chinese sites on a direct connection, like Feiqiao's smart routing).
3. Tap **+** in the top-right corner → **Add from clipboard**.
4. Tap the big button on the home screen. The first time, iOS asks to **add VPN configurations** — tap **Allow**. When **VPN** appears in the status bar, you're connected.

## Why there is no Feiqiao for iPhone

- Apple only allows VPN apps on the App Store from developers enrolled as an **organization**, not as individuals.
- Self-signed installs (AltStore, Sideloadly, free Xcode signing) don't get the VPN entitlement, so the app would install but never connect.
