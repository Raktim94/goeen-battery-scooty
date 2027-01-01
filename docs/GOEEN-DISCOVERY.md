# Goeen scooter: what was found over Bluetooth (2027-01-01)

Read-only probe from a Mac (scan, connect, list services, passive listen). Nothing was written to the scooter.

| Item | Result |
| --- | --- |
| Advertised name | `Goeen-BLE_xxxxxx` (suffix = last bytes of the module's address) |
| Advertised services | `0x1812` (HID), `0xfff0` (vendor) |
| Device Information (`0x180a`) | manufacturer string `POLYC`, model and serial `000001` (placeholders) |
| Vendor service `fff0` | `fff1` notify, `fff2` write / write-without-response |
| Vendor service `ae00` | `ae01` write-without-response, `ae02` notify |
| Passive notifications | **none** on `fff1` or `ae02` in 25 s |
| Behaviour | the module **disconnects itself** a few seconds after connecting if it does not get a valid request |

## What this means

- It is **not** the open JBD/Xiaoxiang protocol (that uses service `ff00`).
- The module sends nothing until it receives a request in its own, undocumented format, and it may require a handshake. Public search found no protocol documentation for Goeen.
- So the dashboard cannot show live values from this scooter yet. Everything else (dials, range, temperature, warnings, history) is built and waits for a decoder.
- Guessing bytes to send is not safe: unknown commands could change scooter settings. This project only sends requests it knows to be read-only.

## How to get it decoded (your own scooter, your own app)

1. On the Android phone: Settings → About phone → tap **Build number** 7 times → Developer options → enable **Bluetooth HCI snoop log**. Toggle Bluetooth off and on.
2. Open the official Goeen app, connect, look at the battery / status screens for 2 to 3 minutes. Note what the app shows at that moment (charge %, voltage, temperature, range) with the time.
3. Turn the snoop log off. Collect the log: `adb bugreport goeen-bugreport.zip` (the file `btsnoop_hci.log` is inside `FS/data/misc/bluetooth/logs/` or similar).
4. Share the log and your notes. Requests and replies can then be matched to the numbers the app showed, and a read-only adapter written and tested.

This only records your own phone talking to your own scooter. It does not bypass any authentication.
