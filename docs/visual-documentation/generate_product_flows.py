from pathlib import Path
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A3, landscape
from reportlab.lib.colors import HexColor, white
from reportlab.pdfbase.pdfmetrics import stringWidth
import textwrap


ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "output" / "pdf" / "chatshop-product-flows-and-schema-map.pdf"
OUT.parent.mkdir(parents=True, exist_ok=True)
W, H = landscape(A3)

BG = HexColor("#171D27")
PANEL = HexColor("#202A38")
BLUE = HexColor("#063C70")
BLUE2 = HexColor("#07518F")
TEAL = HexColor("#087C83")
PURPLE = HexColor("#563D83")
GOLD = HexColor("#B87912")
RED = HexColor("#873C45")
EDGE = HexColor("#83A8C7")
MUTED = HexColor("#C1CED9")
INK = HexColor("#F2F6FA")
GREEN = HexColor("#347457")


def base(c, page, title, subtitle):
    c.setFillColor(BG)
    c.rect(0, 0, W, H, stroke=0, fill=1)
    c.setFillColor(INK)
    c.setFont("Helvetica-Bold", 23)
    c.drawString(38, H - 42, title)
    c.setFillColor(MUTED)
    c.setFont("Helvetica", 10)
    c.drawString(39, H - 60, subtitle)
    c.setStrokeColor(HexColor("#344659"))
    c.line(38, H - 72, W - 38, H - 72)
    c.setFont("Helvetica", 8)
    c.setFillColor(MUTED)
    c.drawString(39, 19, "ChatShop AI  |  Source: checked-in backend/frontend code + MongoDB collection catalog  |  Logical references are application-level")
    c.drawRightString(W - 39, 19, f"{page} / 5")


def paragraph(c, txt, x, y, width, size=8, leading=10, color=INK, font="Helvetica"):
    c.setFillColor(color)
    c.setFont(font, size)
    words = txt.split()
    lines, line = [], ""
    for word in words:
        trial = (line + " " + word).strip()
        if stringWidth(trial, font, size) > width and line:
            lines.append(line)
            line = word
        else:
            line = trial
    if line:
        lines.append(line)
    for ln in lines:
        c.drawString(x, y, ln)
        y -= leading
    return y


def node(c, x, y, w, h, title, detail="", color=BLUE, title_size=10, detail_size=7.2):
    c.setFillColor(color)
    c.setStrokeColor(HexColor("#5D8DB8"))
    c.setLineWidth(0.8)
    c.roundRect(x, y, w, h, 9, stroke=1, fill=1)
    c.setFillColor(INK)
    # Keep long collection lists inside their node rather than spilling over edges.
    while title_size > 5.8 and stringWidth(title, "Helvetica-Bold", title_size) > w - 10:
        title_size -= 0.25
    c.setFont("Helvetica-Bold", title_size)
    c.drawCentredString(x + w / 2, y + h - 16, title)
    if detail:
        # Centered wrapped detail
        lines, line = [], ""
        for word in detail.split():
            trial = (line + " " + word).strip()
            if stringWidth(trial, "Helvetica", detail_size) > w - 14 and line:
                lines.append(line)
                line = word
            else:
                line = trial
        if line:
            lines.append(line)
        yy = y + h - 29
        c.setFont("Helvetica", detail_size)
        c.setFillColor(HexColor("#E0EAF2"))
        for ln in lines[:4]:
            c.drawCentredString(x + w / 2, yy, ln)
            yy -= detail_size + 2


def arrow(c, x1, y1, x2, y2, label="", dashed=False, color=EDGE):
    c.setStrokeColor(color)
    c.setFillColor(color)
    c.setLineWidth(1.15)
    if dashed:
        c.setDash(3, 2)
    c.line(x1, y1, x2, y2)
    c.setDash()
    import math
    a = math.atan2(y2-y1, x2-x1)
    s = 5
    p1 = (x2-s*math.cos(a-0.5), y2-s*math.sin(a-0.5))
    p2 = (x2-s*math.cos(a+0.5), y2-s*math.sin(a+0.5))
    path = c.beginPath(); path.moveTo(x2,y2); path.lineTo(*p1); path.lineTo(*p2); path.close()
    c.drawPath(path, stroke=0, fill=1)
    if label:
        c.setFont("Helvetica-Bold", 6.5)
        c.setFillColor(HexColor("#FFE29B"))
        c.drawCentredString((x1+x2)/2, (y1+y2)/2+5, label)


def panel(c, x, y, w, h, heading, subtitle=""):
    c.setFillColor(PANEL); c.setStrokeColor(HexColor("#394B5E"))
    c.roundRect(x, y, w, h, 12, fill=1, stroke=1)
    c.setFillColor(INK); c.setFont("Helvetica-Bold", 12); c.drawString(x+14, y+h-22, heading)
    if subtitle:
        c.setFillColor(MUTED); c.setFont("Helvetica", 7.2); c.drawString(x+14, y+h-35, subtitle)


def page1(c):
    base(c, 1, "1. WhatsApp Customer + AI Sales Assist", "Incoming message, customer/conversation persistence, product and stock lookup, optional bill intent, outbound reply. Bill creation occurs only on the configured bill-intent path.")
    # main inbound pipeline
    xs = [38, 214, 390, 566, 742, 918]
    widths = [150]*6
    labels = [
        ("Meta WhatsApp", "Webhook event / inbound text", BLUE),
        ("Tenant resolve", "User.whatsappConfig.phoneNumberId + connected", BLUE),
        ("Persist inbound", "Customer upsert → Conversation get/create → Message", TEAL),
        ("Billing intent?", "Feature flags + text intent + customer eligibility", GOLD),
        ("Assistant product path", "Product search + stock check + AI/local rules", PURPLE),
        ("Send & record", "WhatsApp API → Message + status receipt", TEAL),
    ]
    y, h = 605, 76
    for x,(t,d,col) in zip(xs, labels): node(c,x,y,150,h,t,d,col)
    for i,label in enumerate(["event","resolve","persist","no bill intent","send"]): arrow(c,xs[i]+150,y+h/2,xs[i+1],y+h/2,label)
    # DB mappings row
    dbs = [
        ("whatsappwebhookjobs", "idempotent queued event", BLUE),
        ("users", "tenant/channel config", BLUE),
        ("customers · conversations · messages", "userId/customerId; conversationId is app association", TEAL),
        ("whatsappbilldrafts", "only bill-intent draft; embedded items + expiry", GOLD),
        ("products · inventoryitems · whatsappaiusages", "Product.stock or serialized units; quota usage", PURPLE),
        ("messages · whatsappbilljobs · whatsappInvoicePdfs.files/chunks", "outbound message; optional invoice PDF job", TEAL),
    ]
    for x,(t,d,col) in zip(xs, dbs):
        node(c,x,500,150,74,t,d,col,title_size=6.8,detail_size=6.2)
        arrow(c,x+75,y,x+75,574,"writes / reads",dashed=True)
    # decision branches
    panel(c,38,295,540,166,"Branch A — normal AI/product reply","whatsappAssistant.service.js; gated by shop AI/auto-reply settings and message eligibility")
    node(c,60,336,145,74,"Product retrieval","Vector search (if enabled), then text search",PURPLE)
    node(c,236,336,145,74,"Stock validation","Product.stock; serialized stock from InventoryItem",PURPLE)
    node(c,412,336,145,74,"Generate response","Gemini only if policy/key/quota allow; otherwise local rules",PURPLE)
    arrow(c,205,373,236,373,"candidate products")
    arrow(c,381,373,412,373,"verified facts")
    panel(c,612,295,540,166,"Branch B — explicit bill creation","whatsappBilling.handleIncoming; config + eligible customer + confirmation are required")
    node(c,634,336,145,74,"Draft quote","whatsappbilldrafts; customer/store/items/dueDate/hash",GOLD)
    node(c,810,336,145,74,"Confirm hash","Expiry/status checked; cancel/TTL path can stop",GOLD)
    node(c,986,336,145,74,"Checkout + PDF","Invoice/Order/Payment/EMI; queue PDF and send",GOLD)
    arrow(c,779,373,810,373,"confirm")
    arrow(c,955,373,986,373,"valid")
    arrow(c,687,500,687,410,"draft record",dashed=True,color=HexColor("#F2C45C"))
    arrow(c,1061,336,1061,304,"GridFS + message",dashed=True,color=HexColor("#F2C45C"))
    # legend and notes
    panel(c,38,88,1114,175,"How to read this flow","Solid arrows are request/event progression. Dashed arrows map operations to persisted collections. Colors separate channel/core data, AI catalog, and optional billing.")
    paragraph(c,"The webhook resolves a connected merchant by phoneNumberId. The messaging service upserts the customer and conversation and stores the inbound message before billing/assistant routing. A bill draft is not created for ordinary chat. Product retrieval rechecks current stock; serialized products use inventory unit counts. Outbound provider callbacks update message delivery state.",55,218,1065,8.5,12)
    paragraph(c,"Schema links: customers.userId → users._id; conversations.userId → users._id and customerId → customers._id; messages.userId/customerId → users/customers. messages.conversationId is an application association (no declared Mongoose ref). Product.userId → users; InventoryItem.productId → products. GridFS invoice files are linked through job result IDs.",55,163,1065,8,11,MUTED)
    c.showPage()


def page2(c):
    base(c,2,"2. Retail Sale → Invoice → EMI / NBFC","Verified `/api/emi` sales and checkout paths. Store and permission scope are checked before data changes; transaction availability depends on MongoDB deployment topology.")
    panel(c,38,458,1114,265,"Sales entry and checkout","Frontend Billing / New Sale → Express EMI route → validation + RBAC + tenant/store scope → checkoutService")
    top = [(60,"Staff UI","New Sale / customer / stock"),(240,"API + guards","POST /api/emi/stores/:storeId/checkout\nneed(invoice.create) · validate\nloadStore + tenant scope"),(420,"Catalog + customer","Product + Customer\nInventoryItem availability"),(600,"Checkout service","withTxn + scoped writes\nCounter sequence + audit"),(780,"Invoice + order","Invoice + Order bridge\nembedded invoice lines"),(960,"Payment / finance","Payment; optional EMI\ninstallments / NBFC / approval")]
    for x,t,d in top:
        node(c,x,585,150,86,t,d,BLUE if x<600 else TEAL,detail_size=6.0 if t == "API + guards" else 7.2)
    for i in range(len(top)-1): arrow(c,top[i][0]+150,628,top[i+1][0],628,"validated data" if i==1 else "create/update")
    # return/report path
    node(c,250,485,190,68,"Result to UI","invoice totals, receipt, EMI schedule",GREEN)
    node(c,495,485,190,68,"Side effects","stock decrement · journal · audit",PURPLE)
    node(c,740,485,190,68,"Customer views","invoice / contract / payment history",BLUE2)
    arrow(c,1035,585,345,553,"success response")
    arrow(c,675,519,740,519,"read by customer API")
    arrow(c,600,585,590,553,"accounting effects",dashed=True)
    # collection connection map
    panel(c,38,120,1114,315,"Collections and named links","Solid edges represent declared refs or explicit checkout writes. Embedded child arrays stay inside their parent document.")
    coords = {
        "customers":(65,322),"products":(65,235),"inventoryitems":(250,322),"stores":(250,235),
        "invoices":(445,322),"orders":(445,235),"payments":(645,322),"emicontracts":(645,235),
        "emiinstallments":(845,322),"nbfccases":(845,235),"approvals":(1015,322),"journalentries":(1015,235),
    }
    for name,(x,y0) in coords.items():
        node(c,x,y0,125,50,name,"_id",BLUE2,title_size=8,detail_size=6.5)
    arrow(c,190,347,250,347,"productId")
    arrow(c,190,260,250,347,"storeId / tenantId")
    arrow(c,375,347,445,347,"lines[].productId")
    arrow(c,190,347,445,347,"customerId",dashed=True)
    arrow(c,570,347,645,347,"invoiceId")
    arrow(c,570,260,645,260,"invoiceId / contractId")
    arrow(c,770,260,845,347,"contractId")
    arrow(c,770,347,845,260,"invoiceId + partnerId")
    arrow(c,770,347,1015,260,"source/refId (polymorphic)",dashed=True)
    arrow(c,375,260,445,260,"Order bridge")
    arrow(c,770,347,1015,347,"approval target/refId",dashed=True)
    paragraph(c,"More explicit refs: Invoice.storeId → Store; Invoice.customerId → Customer; Invoice.emiContractId → EmiContract; Invoice.orderId → Order; Payment.invoiceId → Invoice and Payment.installments[] → EmiInstallment; EmiInstallment.contractId → EmiContract and storeId → Store; NbfcCase.partnerId → NbfcPartner. Invoice.lines[] and ledger lines are embedded snapshots. JournalEntry.refType/refId and Approval.refModel/refId are polymorphic application links.",57,189,1065,7.6,10,MUTED)
    paragraph(c,"Consistency note: withTxn uses Mongo sessions/transactions when supported. On standalone MongoDB the helper falls back to non-transactional writes with compensating undo steps; do not assume replica-set atomicity in every deployment.",57,145,1065,8,11,HexColor("#FFE29B"))
    c.showPage()


def page3(c):
    base(c,3,"3. Merchant Signup, Login & Platform Subscription","Auth identity and platform billing are separate from customer WhatsApp login. JWT carries application identity; plans are selected by code/version.")
    panel(c,38,440,1114,283,"Merchant identity and session","Auth routes + User model + JWT middleware + role gates")
    xs=[58,235,412,589,766,943]
    steps=[
        ("Register","/api/auth/register\nvalidate fields + email"),("User record","users._id\nverification/reset hashes"),("Verify account","email/phone verification\naccount eligibility"),("Login","password + optional 2FA\nrate/error handling"),("Issue JWT","sign token; no session collection\nclient stores token"),("Protected API","verify token → req.user\nadmin / EMI permission checks")]
    for x,(t,d) in zip(xs,steps): node(c,x,596,150,78,t,d,BLUE)
    for i,label in enumerate(["register","verify","credentials","JWT","authorized"]): arrow(c,xs[i]+150,635,xs[i+1],635,label)
    node(c,255,475,190,68,"Profile API","/api/users/profile\nread/update users",TEAL)
    node(c,514,475,190,68,"RBAC context","role, tenantId, emiRoles[]\nstore/custom role scope",PURPLE)
    node(c,773,475,190,68,"Audit trail","auditlogs.actor/tenantId\nadmin actions",GOLD)
    arrow(c,1018,596,350,543,"profile routes")
    arrow(c,445,509,514,509,"identity context")
    arrow(c,704,509,773,509,"sensitive mutations")
    panel(c,38,115,1114,300,"Plan → invoice → gateway → subscription state","Subscription and webhook paths under `/api/subscriptions`, `/api/webhooks`, admin billing. Idempotent payment events protect repeat delivery.")
    bill=[(65,"Plan catalog","plans._id\nselected by code/version"),(260,"Invoice","platforminvoices._id\nmerchantId → users"),(455,"Payment","platformpayments._id\ninvoiceId → invoice"),(650,"Gateway event","paymentevents._id\ngateway event idempotency"),(845,"Subscription update","users.subscription\nplan code + lastInvoiceId"),(1040,"Refund / audit","platformrefunds\nsubscriptionevents")]
    for x,t,d in bill: node(c,x,281,145,78,t,d,TEAL if x<650 else PURPLE,title_size=9)
    for i,label in enumerate(["invoice","pay","webhook","activate","refund"]): arrow(c,bill[i][0]+145,320,bill[i+1][0],320,label)
    paragraph(c,"Important links: PlatformInvoice.merchantId → User; PlatformPayment.merchantId → User and invoiceId → PlatformInvoice; PlatformRefund.paymentId → PlatformPayment and invoice/credit note → PlatformInvoice; SubscriptionEvent merchant/actor → User. PaymentEvent retains gateway identifiers as event data (no FK implied). BillingCounter allocates sequence values. User.subscription.plan is a string code, not a Plan ObjectId reference.",58,233,1060,8,11,MUTED)
    paragraph(c,"Errors: invalid credentials, unverified/disabled accounts, 2FA challenges, permission failures, validation errors, gateway failures and duplicate webhook events are handled at the API/service boundary; response status and persisted event state depend on the specific route outcome.",58,172,1060,8,11,MUTED)
    c.showPage()


def page4(c):
    base(c,4,"4. Tenant Access, Website Assistant & Operations","Application topology and major cross-cutting flows: frontend, API, MongoDB, optional Redis/BullMQ worker, and operational monitoring.")
    panel(c,38,450,1114,273,"Application request and data-access architecture","Frontend feature → service client → Express router → middleware → controller/service → Mongoose model → MongoDB")
    arch=[(58,"React frontend","Login · Inbox · Catalog\nBilling · Admin · Chatbot"),(243,"HTTP / Socket.IO","API service clients\nJWT bearer + realtime events"),(428,"Express API","/api/auth · /api/users\n/api/emi · /api/assistant"),(613,"Middleware","JWT · rate limits · validation\nRBAC · tenant/store scope"),(798,"Service + model","business rules + Mongoose\nscoped query / save / aggregate"),(983,"MongoDB","48 catalog collections\n+ GridFS invoice PDF")]
    for x,t,d in arch: node(c,x,594,150,82,t,d,BLUE if x<658 else TEAL,title_size=9)
    for i,label in enumerate(["HTTP","route","guard","query","read/write"]): arrow(c,arch[i][0]+150,635,arch[i+1][0],635,label)
    panel(c,38,132,540,286,"Website assistant (visitor help)","Distinct from WhatsApp customer AI reply")
    node(c,58,300,145,70,"Chatbot UI","/api/assistant/chat / stream",BLUE)
    node(c,230,300,145,70,"Planner + facts","plans, settings, platformsettings",PURPLE)
    node(c,402,300,145,70,"Provider / local","Claude or Gemini by config; fallback rules",PURPLE)
    arrow(c,203,335,230,335,"request")
    arrow(c,375,335,402,335,"task context")
    node(c,147,186,205,62,"Assistant telemetry","assistantrequests · assistantdays · assistantstatuses",TEAL,title_size=8)
    arrow(c,475,300,352,248,"persist request / stats",dashed=True)
    panel(c,612,132,540,286,"Queues, Guardian & deployment","Worker/Redis optional; MongoDB is external to Compose")
    node(c,632,300,145,70,"Webhook intake","whatsappwebhookjobs + locks",BLUE)
    node(c,804,300,145,70,"Redis / BullMQ","async worker when enabled",PURPLE)
    node(c,976,300,145,70,"Worker","bill jobs / PDF / retry",TEAL)
    arrow(c,777,335,804,335,"enqueue")
    arrow(c,949,335,976,335,"claim + process")
    node(c,632,186,145,62,"system_incidents","error events + audit + notices",RED,title_size=8)
    node(c,804,186,145,62,"system_health_checks","health snapshots",RED,title_size=7.5)
    node(c,976,186,145,62,"Nginx → API","Docker API + worker + Redis",BLUE2,title_size=8)
    arrow(c,1048,300,704,248,"failure / incident",dashed=True,color=HexColor("#E48D8D"))
    # tenant inset
    panel(c,38,92,1114,25,"Tenant security boundary","JWT identity → users.tenantId / EMI tenant context → Store lookup → permission (`need` / `can`) → scoped query. `tenants._id` follows the owner User id by application convention; only schema-declared refs are treated as refs.")
    c.showPage()


COLLECTIONS = [
    ("CRM + Commerce", BLUE, [
        "users", "customers", "conversations", "messages", "products", "orders", "internalnotes", "announcements", "auditlogs", "platformsettings"]),
    ("Platform Billing", TEAL, [
        "plans", "platforminvoices", "platformpayments", "paymentevents", "platformrefunds", "subscriptionevents", "billingcounters"]),
    ("EMI + Retail", PURPLE, [
        "tenants", "stores", "settings", "counters", "customroles", "inventoryitems", "invoices", "payments", "emicontracts", "emiinstallments", "nbfcpartners", "nbfccases", "journalentries", "approvals", "notifications"]),
    ("Assistant + Queues + Ops + GridFS", GOLD, [
        "assistantrequests", "assistantdays", "assistantstatuses", "whatsappaiusages", "whatsappbilldrafts", "whatsappbilljobs", "whatsappwebhookjobs", "whatsappwebhooklocks", "reserved_emails", "system_incidents", "system_error_events", "system_audit_logs", "system_notifications", "system_health_checks", "whatsappInvoicePdfs.files", "whatsappInvoicePdfs.chunks"]),
]

REL = {
"users":"tenantId/adminShopId → users; emiRoles[].storeId → stores; customRoleId → customroles; subscription.lastInvoiceId → platforminvoices",
"customers":"userId → users; kycVerifiedBy → users",
"conversations":"userId → users; customerId → customers; assignedTo → users",
"messages":"userId → users; customerId → customers; replyTo → messages; conversationId = app association",
"products":"userId → users",
"orders":"userId → users; customerId → customers; items[].productId → products; invoiceId → invoices",
"internalnotes":"userId/createdBy → users; customerId → customers",
"announcements":"sentBy + recipients[] → users (embedded refs)",
"auditlogs":"actor/tenantId → users; entityId polymorphic",
"platformsettings":"singleton key; nested settings embedded",
"plans":"users.subscription.plan → code/version (string association)",
"platforminvoices":"merchantId → users; payment/refund links → platformpayments/platformrefunds",
"platformpayments":"merchantId → users; invoiceId → platforminvoices",
"paymentevents":"gateway event identifiers; no FK inferred",
"platformrefunds":"paymentId → platformpayments; invoice → platforminvoices; merchant/requestedBy → users",
"subscriptionevents":"merchant/actor → users; invoice/payment IDs by app flow",
"billingcounters":"sequence key/value; no parent ref",
"tenants":"owner user id uses owner convention; confirm declared schema for exact ref",
"stores":"tenantId → Tenant (declared tenant scope)",
"settings":"scope/scopeId; tenant/store setting document",
"counters":"tenant/store scope; sequence allocator",
"customroles":"createdBy → users; tenant scope; users.emiRoles[].customRoleId",
"inventoryitems":"tenantId → users; storeId → stores; productId → products; invoiceId → invoices",
"invoices":"store/customer/contract/order links; lines[] embedded with product refs/snapshots",
"payments":"invoiceId → invoices; contract/customer/store; installment allocations embedded refs",
"emicontracts":"store/invoice/customer/agent → stores/invoices/customers/users",
"emiinstallments":"contractId → emicontracts; storeId → stores; customerId → customers",
"nbfcpartners":"partner configuration; referenced by NBFC cases",
"nbfccases":"store/invoice/customer/partner → stores/invoices/customers/nbfcpartners",
"journalentries":"store/user refs; refType/refId polymorphic source",
"approvals":"store/requestedBy/decidedBy; refModel/refId polymorphic target",
"notifications":"store/customer/contract/installment/message links",
"assistantrequests":"request lifecycle; taskResults embedded; TTL expiresAt",
"assistantdays":"daily aggregate; metrics embedded",
"assistantstatuses":"singleton status; last success/error embedded",
"whatsappaiusages":"per-shop/phone quota window; tracking association",
"whatsappbilldrafts":"tenant/customer/store + embedded items; confirmation lifecycle",
"whatsappbilljobs":"invoice/customer/message/GridFS result IDs by job flow",
"whatsappwebhookjobs":"embedded webhook payload + dedupe keys",
"whatsappwebhooklocks":"partition lease; no business FK assumed",
"reserved_emails":"previousUserId → users",
"system_incidents":"shopId/userId/assignedTo → users",
"system_error_events":"incidentId → system_incidents",
"system_audit_logs":"actorUserId → users; incidentId → system_incidents",
"system_notifications":"recipientUserId → users; incidentId → system_incidents",
"system_health_checks":"health snapshots; no parent ref",
"whatsappInvoicePdfs.files":"GridFS file metadata; _id referenced by job result",
"whatsappInvoicePdfs.chunks":"GridFS chunks → files.files_id",
}


def page5(c):
    base(c,5,"5. Complete MongoDB Collection & Connection Map","All 48 collection names observed in the configured database catalog. Each card shows `_id` plus key declared refs or app-level associations; see existing full README/Mermaid pack for field-level detail.")
    cols_x=[38,321,604,887]
    col_w=265
    for (group,color,names),x in zip(COLLECTIONS,cols_x):
        top=H-98
        h=H-133
        panel(c,x,43,col_w,h,group,f"{len(names)} collections  •  PK: _id  •  arrows/IDs are logical")
        # rows fit inside panel, each card approx 35px
        row_h=36
        y=top-57
        avail=max(1,len(names))
        if len(names)>13: row_h=34
        for name in names:
            c.setFillColor(color); c.setStrokeColor(HexColor("#60758A")); c.roundRect(x+10,y-27,col_w-20,31,5,fill=1,stroke=1)
            c.setFillColor(INK); c.setFont("Helvetica-Bold",7.5); c.drawString(x+17,y-7,name)
            c.setFont("Helvetica",5.9); c.setFillColor(HexColor("#E1E9F0"))
            rel=REL.get(name,"No verified relationship captured")
            # wrap per card by actual pixel width
            lines=[]; line=""
            for word in rel.split():
                trial=(line+" "+word).strip()
                if stringWidth(trial,"Helvetica",5.9)>col_w-35 and line:
                    lines.append(line); line=word
                else: line=trial
            if line: lines.append(line)
            for j,ln in enumerate(lines[:2]): c.drawString(x+17,y-16-j*7,ln)
            y -= row_h
    # relationship legend overlays footer top region
    c.setFillColor(MUTED); c.setFont("Helvetica",6.5)
    c.drawString(40,29,"Legend: PK = MongoDB _id  |  → = schema-declared Mongoose ref when confirmed  |  app association/polymorphic = no FK guarantee  |  embedded arrays stay within parent document  |  GridFS files/chunks are paired by files_id")
    c.showPage()


def main():
    c=canvas.Canvas(str(OUT), pagesize=landscape(A3), pageCompression=1)
    c.setTitle("ChatShop AI — Product Flows and MongoDB Schema Map")
    c.setAuthor("ChatShop AI Technical Documentation")
    c.setSubject("Five connected source-based product and database diagrams")
    for fn in (page1,page2,page3,page4,page5): fn(c)
    c.save()
    print(OUT)


if __name__ == "__main__":
    main()
