# Converzi Phase 1: launch test plan

Use this to test as a real shopkeeper would, before and after the deploy. Each case says what to do and what you should see. Tick the box when it passes; note the bill number or the screenshot when it fails.

**Who should test:** one person as the **owner** (laptop + their phone on WhatsApp) and one as a **cashier** (staff login, second browser). Use a fresh shop account, not the demo shop.

**Test shop data to make first** (Part B does this): 5 items (one sold by kg, one with an IMEI or serial, one with no cost price), 3 customers (one without a phone number), 1 supplier.

---

## Part A: Before you deploy

| # | Check | Expect |
|---|---|---|
| A1 | `npm run migrate` on the production database | Migrations 002–004 run once, no errors |
| A2 | Backend env: `EMI_REQUIRE_APPROVAL` not set | New shops open straight away |
| A3 | Frontend env: `VITE_FEATURE_INBOX`, `VITE_FEATURE_EMI`, `VITE_FEATURE_APPROVALS` not set | Inbox, EMI and Approvals hidden |
| A4 | Restart the backend after every deploy (`npm start` does not reload) | Home stops saying "Link your WhatsApp" once linked |
| A5 | `cd backend && npm test` | All pass (213) |
| A6 | `cd frontend && npx vitest run` | All pass (57). If it fails before any test runs ("reading 'on'"), run it again |
| A7 | `PUBLIC_BASE_URL` and `KHATA_LINK_SECRET` set | Udhaar reminders carry a working UPI pay link |

---

## Part B: First day of a new shop (dashboard)

| # | Do | Expect |
|---|---|---|
| B1 | Sign up a new account | Lands on Home; no "waiting for approval" anywhere |
| B2 | Look at the menu | Home · New bill · Sale bills · Udhaar khata · Parties · Items · Reports, then **More tools** (Purchase bills, Stock, GST & accounts, Billing overview, Payments) and Settings. No Inbox, Orders, EMI or Approvals |
| B3 | Home → Set up your shop card | Steps: business name, Link your WhatsApp, first item, first customer, first bill |
| B4 | Settings → Profile: shop name, address, phone, **UPI ID** | Saved; a wrong UPI ID (e.g. `abc`) is refused |
| B5 | Settings tabs | Profile, Plan & billing, Security only (no Integrations, AI replies, Team, Invoice design) |
| B6 | Bill settings → Shop: add GSTIN (or leave empty for a non-GST shop), terms (tap 2 suggested terms) | Saved; terms appear on the next printed bill |
| B7 | Items → add 5 items (price, cost price, stock; one in kg; one with no cost price) | All listed; low-stock shows for stock ≤ 5 |
| B8 | Parties → Customers → add 3 (one without phone) | Listed with "Added" date; no Channel column |
| B9 | Parties → Suppliers → add 1 | Listed under Suppliers tab |
| B10 | Parties with no customers yet (new shop) | Empty state says "Add customer", not "Connect a channel" |

## Part C: Link WhatsApp assistant

| # | Do | Expect |
|---|---|---|
| C1 | WhatsApp assistant → enter owner's number → enter OTP received | Shows Linked |
| C2 | Refresh Home | Set-up card's "Link your WhatsApp" is ticked (if not: backend not restarted, see A4) |
| C3 | Send "hi" from the owner's phone | Friendly reply listing what it can do, in Hinglish |
| C4 | Send "hi" from a different number | No access to the shop's data |

## Part D: Billing at the counter (dashboard)

| # | Do | Expect |
|---|---|---|
| D1 | New bill → existing customer, 2 items, cash | Bill saved; stock goes down; shows in Sale bills as Paid |
| D2 | New bill → type a new name + phone | Customer is created with the bill |
| D3 | New bill → "Udhaar (pay later)" | Shows in Sale bills → Unpaid; customer appears in Udhaar khata |
| D4 | New bill → part payment (pay ₹100 of ₹500) | Part paid; ₹400 in khata |
| D5 | Bill with the kg item at 1.5 kg | Quantity, price and stock are right to 3 decimals |
| D6 | Bill more than stock | Refused with the item name and stock left |
| D7 | Bill without GST (non-GST shop or "without GST") | Shows "No GST" tag; no tax rows on print |
| D8 | Open a bill → Print 3-inch and Print A4 | Fits the page; shop name, phone, items, GST summary (GST shop), total in words, terms, signature |
| D9 | Open a bill → Download PDF | Hindi names and English print correctly (no boxes) |
| D10 | Open a bill → **Send on WhatsApp** | WhatsApp opens on the customer's chat with the bill summary typed |
| D11 | Owner → Cancel bill (with reason) | Cancelled at once (no approval); stock comes back; sales and khata drop |
| D12 | Sale bills tabs | All · Unpaid & part paid · Overdue · Paid · Cancelled (no EMI / NBFC / approval tabs) |

## Part E: Billing from WhatsApp (owner's phone)

Write the way a shopkeeper would; try Hindi, Hinglish and English.

| # | Send | Expect |
|---|---|---|
| E1 | "Ramesh ko 2 sabun aur 1 kg chini ka bill banao" (Ramesh exists) | One summary with prices from the catalog + Confirm button; no extra questions |
| E2 | Tap Confirm | Bill made; PDF sent back; stock down |
| E3 | "Sunil 9876543210 ko 1 tel ka bill" (new person) | Summary says "New customer: will be saved with this bill"; after Confirm, Sunil is in Parties |
| E4 | "1 sabun ka bill" (no name) | Billed to "Walk-in customer" |
| E5 | "Mohan ka 500 ka udhaar bill, 2 tel" | Paid status = udhaar; shows in Udhaar khata |
| E6 | Bill for more than stock | Clear message with stock left; nothing made |
| E7 | Bill with a wrong phone (e.g. 12345) | Asks for a correct number; nothing made |
| E8 | Tap Confirm twice quickly / old Confirm button | Only one bill |
| E9 | "Cancel" instead of Confirm | Nothing made |
| E10 | Dashboard → Sale bills | **Every** WhatsApp bill is listed (GST invoices, and "Counter bill" rows for bills made before Billing was set up) |
| E11 | Open a "Counter bill" row | Drawer shows items, Paid/Udhaar, Print bill, Cancel bill; Cancel puts stock back |

## Part F: Udhaar khata

| # | Do | Expect |
|---|---|---|
| F1 | Udhaar khata list | Everyone who owes, oldest bill date, total |
| F2 | Open a customer → Record payment ₹200 (cash, then UPI) | Balance goes down; payment in history; oldest bill cleared first |
| F3 | Pay more than owed | Refused |
| F4 | Send reminder (shop **not** connected to WhatsApp Business) | Shows the message; button "Send from my WhatsApp" opens WhatsApp with it typed and a UPI pay link |
| F5 | Open the pay link on a phone | Pay page with the amount; UPI app opens |
| F6 | Customer without phone → reminder | Explains the number is missing |
| F7 | WhatsApp: "Ramesh ka hisaab dikhao" | Statement with running balance |
| F8 | WhatsApp: "Ramesh ne 300 de diye" | Confirm → payment recorded; dashboard khata matches |
| F9 | WhatsApp: "Ramesh ko reminder bhejo" | Sends back a wa.me link; tapping it opens the customer's chat with the reminder typed |
| F10 | WhatsApp: "jinka 30 din se baaki hai sabko yaad dilao" | One link per customer; customers without a phone are listed as not possible |

## Part G: Items, stock and purchases

| # | Do | Expect |
|---|---|---|
| G1 | WhatsApp: "chini ka stock 50 kar do" | Confirm → stock 50; Stock page shows the change |
| G2 | WhatsApp: "sabun ka rate 45 karo" | Confirm → new price used on the next bill |
| G3 | WhatsApp: "kya khatam ho raha hai" | Low-stock list |
| G4 | WhatsApp: "naya item Maggi 14 rupay, 100 pcs" | Confirm → in Items |
| G5 | More tools → Purchase bills → upload a supplier bill photo | Lines read; match to items; confirm → stock up, cost updated, supplier payable up |
| G6 | Reverse that purchase | Stock and payable go back |
| G7 | WhatsApp: "Gupta se chini last time kitne me aayi" | Last purchase rate |

## Part G2: Returns, cancel, supplier payments, expenses

| # | Do | Expect |
|---|---|---|
| R1 | Udhaar bill of 3 items → open it → **Return items** → 1 back | Preview: return value, "off what they owe"; after Save: stock +1, bill shows "Returned 1", Returns card, khata balance down by that amount |
| R2 | Return the rest of a part-paid bill | Udhaar goes to 0 first; "Give back to customer" = what they had paid; choose Cash/UPI |
| R3 | Return on a fully paid cash bill | Whole value shown as refund |
| R4 | Try to return more than is left | Refused |
| R5 | Sale bills list | "Part returned" / "Returned" tag on those bills |
| R6 | Return 1, then cancel the same bill | Only the remaining items go back to stock (not double) |
| R7 | GST & accounts → GST for the month | Output GST lower by the returned items' GST |
| R8 | WhatsApp: "Mohan ne 1 cooker wapas kiya" | Summary with bill, item, udhaar reduced / refund → Confirm → done; dashboard matches |
| R9 | WhatsApp: "last bill cancel karo" / "INV-00012 cancel karo" | Summary of the bill → Confirm → cancelled, stock back |
| R10 | Parties → Suppliers → open one you owe → **Record payment** ₹1,000 (UPI) | "You owe" drops by ₹1,000; payment listed; Reports "You owe suppliers" drops |
| R11 | Pay more than owed | Refused |
| R12 | Undo that payment (reason) | Owed again; shown as "Undone" |
| R13 | WhatsApp: "Gupta ko 2000 de diye" | Summary: owed before/after → Confirm → saved |
| R14 | Reports → Expenses → Add expense (Electricity ₹1,200) | Listed; total and by-category update |
| R15 | Reports page after expenses | Profit card says **Net profit** = gross − expenses |
| R16 | Delete an expense | Gone; net profit goes back up |
| R17 | WhatsApp: "aaj 50 rupay chai", "is mahine kitna kharcha hua", "is mahine ka profit" | Expense saved after Confirm; totals by category; profit reply gives gross, expenses and net |
| R18 | Cashier login | No Return items, no Record payment for suppliers, no Expenses page |

## Part H: Reports and profit

| # | Do | Expect |
|---|---|---|
| H1 | Reports → Today / 7 days / This month | Business cards: Total sales (cash + udhaar), Gross profit, Customers owe you, You owe suppliers |
| H2 | Check gross profit by hand for 2 bills | Sale value without GST minus cost = shown profit |
| H3 | Item with no cost price sold | Profit card says what % of sales it counts |
| H4 | Most profitable items, Biggest udhaar, Stock value, low stock | Match the Items and Udhaar pages |
| H5 | Cancelled bill | Not in sales or profit |
| H6 | Export CSV | Opens in Excel with the business numbers |
| H7 | WhatsApp: "aaj kitna profit hua", "is mahine ki sale" | Same numbers as Reports (paid bills) |
| H8 | WhatsApp: "report pdf bhejo" | PDF arrives |
| H9 | No channel / message charts anywhere in Reports or Home | Hidden |

## Part I: Staff (cashier)

| # | Do | Expect |
|---|---|---|
| I1 | Settings → Staff → add a cashier | Cashier can log in |
| I2 | Cashier's menu | Home, New bill, Sale bills, Stock, account only |
| I3 | Cashier makes a bill | Works; owner sees it |
| I4 | Cashier opens a bill | No Cancel button (approvals are off) |
| I5 | Cashier can't open Reports, Items price edit, Settings | Blocked |

## Part J: Shop details from WhatsApp

| # | Send | Expect |
|---|---|---|
| J1 | "bill pe terms add karo: maal wapas nahi hoga" | Confirm → in Bill settings and on the next print |
| J2 | "terms hata do" | Cleared |
| J3 | "dukaan ka phone 98xxxxxx kar do", "UPI ID shop@okaxis" | Updated in Settings; bad UPI refused |

## Part K: Phone and edge cases

| # | Check | Expect |
|---|---|---|
| K1 | Whole dashboard on a phone (Chrome, 360 px wide) | Bottom bar: Home, New bill, Parties, Udhaar khata; bills and drawers usable |
| K2 | Thermal print from phone / Bluetooth printer | 3-inch layout prints cleanly |
| K3 | Slow internet: make a bill, tap Save twice | Only one bill |
| K4 | Two browsers, same shop, sell the last piece at once | One succeeds, one gets "stock left 0" |
| K5 | Log out / expired login | Back to login, no blank page |
| K6 | Old links (/dashboard/orders, /dashboard/messages) | Go to Sale bills / Home, never a broken page |

---

## Known gaps (not built yet)

1. **Credit note print:** a return is recorded on the bill and in the books, but there's no separate credit-note PDF; the printed bill still shows the original items.
2. **Returns on old counter bills** (made before Billing was set up): only the whole bill can be cancelled.
3. **Exchange** (return + new item in one step): do a return, then a new bill.
4. **Sending bills and reminders from the shop's own business number** needs WhatsApp Business (Settings → Integrations, currently hidden); until then they go through the shopkeeper's WhatsApp via a link.

## If something fails

Write down: the case number, what you sent or clicked, what you saw, the time, and the shop's login email. For WhatsApp cases, screenshot the chat. Check the backend logs at that time.
