"""Build per-collection Mermaid flowcharts and the companion PDF from audited index data."""
from pathlib import Path
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak, Flowable
from reportlab.pdfbase.pdfmetrics import stringWidth

ROOT = Path(__file__).resolve().parent
COL = ROOT / "diagrams" / "collections"
OUT = ROOT.parent.parent / "output" / "pdf" / "mongodb-application-visual-documentation.pdf"

# Runtime catalog contains 48 names. Direct endpoint verbs are listed only when confirmed in route code.
rows = [
("users","User","auth, users, admin","auth/User services","Register, Login, Settings, Admin, Staff","POST /api/auth/register; GET/PUT /api/users/profile; config, verification, password and account routes","GET /api/auth/login; GET /api/users/profile; admin routes","PUT /api/users/profile, /password, channel config, 2FA; auth reset/verification","DELETE /api/users/account; admin user routes","User refs; tenantId self-ref; embedded subscription/config/roles"),
("customers","Customer","customers, channel webhooks, EMI","Customer service/controller","Customers, Inbox, Billing","POST /api/customers; channel inbound upsert","GET /api/customers[/:id], customer/inbox/EMI reads","PUT /api/customers/:id, tags, block; KYC paths","DELETE /api/customers/:id","User, kycVerifiedBy -> User; orders/conversations/messages/contracts ref customer"),
("conversations","Conversation","conversations, messages, inbound channels","Conversation service/controller","Messages inbox","Inbound channel upsert; API write via service","GET /api/conversations; inbox summary endpoints","PUT /api/conversations/:id/{read,status,assign,tags}","UNKNOWN (no delete route found)","User, Customer, assignedTo User; messages conversationId APP association"),
("messages","Message","messages, WhatsApp/Instagram/Facebook","Message, inbound, channel services","Messages, ChatThread, Composer","POST /api/messages/send; inbound webhooks","GET /api/messages[/:customerId], conversation reads","PUT read/edit; delivery/status updates","DELETE /api/messages/:id (soft delete)","User, Customer, replyTo Message, seenBy User; conversationId indexed without ref"),
("products","Product","products, WhatsApp bill, EMI sales","Product service/controller, embedding worker","Products, ProductFormModal, NewSale","POST /api/products; seed and service paths","GET /api/products[/:id]; vector search","PUT /api/products/:id; embedding updates","DELETE /api/products/:id","User owner; Order/Invoice/Inventory/BillDraft reference product"),
("orders","Order","orders, EMI bridge","Order service/controller, bridge service","Orders, OrderDrawer, EmiPayment","POST /api/orders; counter sale bridge","GET /api/orders[/:id], stats","PUT /api/orders/:id/status; payment updates","DELETE /api/orders/:id","User, Customer, embedded items[].Product, optional Invoice"),
("internalnotes","InternalNote","customers","Customer controller/service","CustomerDrawer","POST /api/customers/:id/notes","GET /api/customers/:id/notes","No update route found","DELETE /api/customers/notes/:noteId","User, Customer, createdBy User"),
("announcements","Announcement","users/admin","Admin tools","Dashboard announcements","Admin announcement routes (inspect admin.routes.js)","GET /api/users/announcements; admin reads","Admin announcement routes","Admin announcement routes","No declared refs assumed"),
("auditlogs","AuditLog","admin, billing","Admin/billing audit helper","Admin billing/admin views","Admin and billing audit writes","Admin audit/report reads","UNKNOWN","UNKNOWN","Distinct platform audit collection; inspect schema for fields/refs"),
("platformsettings","PlatformSettings","admin tools, billing settings","admin tools and billing settings service","Settings, public landing","Admin settings routes","GET /api/settings/public; admin settings reads","PUT admin settings routes","UNKNOWN","Singleton/settings payload; embedded setting data"),
("whatsappaiusages","WhatsAppAIUsage","WhatsApp AI","WhatsApp AI service","Messages assistant path","Quota upsert on WhatsApp AI request","Quota lookup by user and window","Atomic count increment","TTL expiry, no API delete","User ref; unique userId + windowStart"),
("whatsappbilldrafts","WhatsAppBillDraft","WhatsApp billing","WhatsApp bill service","Messages / WhatsApp bill flow","Bill draft creation from WhatsApp conversation","Draft confirmation/status lookup","Status and invoice linkage updates","TTL expiry; cancel status","User tenant, Customer, Store, embedded Product items, Invoice"),
("whatsappbilljobs","WhatsAppBillJob","WhatsApp bill queue","WhatsApp bill queue worker","Messages / invoice delivery","Queue service creates job","Worker claims job","Worker retries/completes job","TTL policy when deleteAfter reached","Invoice, Customer, Message; GridFS pdfFileId"),
("whatsappwebhookjobs","WhatsAppWebhookJob","WhatsApp webhook queue","webhook queue service/worker","No direct CRUD UI; inbox receives effects","Verified webhook enqueue","Worker claims job","Worker status/retry updates","TTL policy when deleteAfter reached","payload is embedded Mixed; no entity ref"),
("whatsappwebhooklocks","WhatsAppWebhookLock","WhatsApp webhook queue","webhook queue service","No direct frontend","Atomic lease acquire","Lease lookup","Lease renewal/release","TTL expiry","Partition key lease; no business FK"),
("plans","Plan","platform billing","billing plans service","PlanBilling, Admin Billing Plans","POST /api/admin/plans","GET /api/subscriptions/plans; GET /api/admin/plans","PATCH /api/admin/plans/:code (new version) ","Deactivation/version path; no delete route","createdBy -> User; subscription stores code/version as values"),
("platforminvoices","PlatformInvoice","platform billing","invoice/revenue services","PlanBilling, Admin Invoices","Checkout/manual invoice service; POST /api/admin/platform-invoices","GET /api/subscriptions/invoices; admin list/detail","Payment state allocation, void endpoint","No delete; immutable issued docs","merchantId -> User; allocations/paymentId -> PlatformPayment; originalInvoiceId self; refundId -> Refund"),
("platformpayments","PlatformPayment","platform billing","payments service","PlanBilling, Admin Payments","Checkout/manual receipt services","GET /api/subscriptions/payments; admin views","Gateway sync/status/refund allocation","No direct delete route","merchantId -> User; invoiceId -> PlatformInvoice; refunds -> payment"),
("paymentevents","PaymentEvent","Razorpay webhook","payments service","No direct CRUD UI","POST /api/webhooks/razorpay event ingestion","Webhook dedupe/reconciliation","Event attempt/result update","No delete route found","Gateway + eventId idempotency key; refs retained as summary IDs"),
("platformrefunds","PlatformRefund","platform billing","payments service","Admin Billing Payments","Refund service / admin refund endpoint","Admin refund history","Refund status processing","No delete route","paymentId -> PlatformPayment; invoiceId, creditNoteId -> PlatformInvoice; merchant/requestedBy -> User"),
("subscriptionevents","SubscriptionEvent","platform billing","subscriptions service/jobs","PlanBilling history/admin billing","Subscription lifecycle service/job","Subscription history and reporting","Append event lifecycle; no normal update","No delete route","merchantId/actor -> User; invoiceId/paymentId -> platform billing models"),
("billingcounters","BillingCounter","platform billing","invoice numbering service","No direct frontend","Atomic sequence allocation","Read by invoice service","Atomic increment","No route","Key/seq only"),
("tenants","Tenant","EMI","tenant bootstrap/admin services","Billing activation/admin","Owner onboarding/provisioning service","EMI context/admin routes","Tenant status/settings admin paths","No ordinary user delete route","_id is User id (ref); one tenant per shop owner by design"),
("stores","Store","EMI","sales/settings/team services","Billing Settings, Stock, NewSale","Store administration routes","EMI store-scoped routes","Store settings/admin routes","No ordinary delete route","tenantId injected by tenantScope (User ref); child refs use Store"),
("settings","Setting","EMI","settings service","Billing Settings","Default/platform/tenant/store settings save path","EMI settings read routes","PUT settings APIs","UNKNOWN","Unique scope + scopeId; updatedBy User"),
("counters","Counter","EMI","counter/numbering helpers","No direct frontend","Atomic sequence upsert","Invoice/receipt/contract generation","Atomic increment","No route","tenantId injected; key + seq"),
("customroles","CustomRole","EMI","team service, RBAC","Staff Settings","Custom role creation route","Staff role and permission reads","Role permission/active update","UNKNOWN","createdBy User; tenantId injected; User.emiRoles[].customRoleId -> CustomRole"),
("emicontracts","EmiContract","EMI","emi/checkout/dues/approval services","EMI list/detail, Accounts","Contract creation at checkout/sale","EMI routes/reports","Contract state, payments, followups","Cancel/close via domain state; no hard delete","Store, Invoice, Customer, assignedAgent User; tenantId injected; embedded followUps"),
("emiinstallments","EmiInstallment","EMI","checkout/dues/overdue services","EMI detail/payments","Generated with contract","EMI due lists/detail","Payment allocation/status updates","No delete route; cancel state","EmiContract, Store, Customer; tenantId injected"),
("nbfcpartners","NbfcPartner","EMI admin","super service","Admin EMI partners","Super-admin partner API","Partner list/detail","Partner settings/status","No delete route verified","Platform partner; no tenant scope"),
("nbfccases","NbfcCase","EMI","super/checkout/report services","EMI detail/admin records","Sale/financing route","EMI case/report routes","Status/history updates","No delete route verified","Store, Invoice, Customer, NbfcPartner; tenantId injected; embedded history"),
("journalentries","JournalEntry","EMI accounting","postings/ledger services","Accounts, reports","Posting services append ledger","Ledger/report routes","Insert-only; reversal entries for correction","Blocked by schema hooks","Store, createdBy User; refType/refId polymorphic APP; tenantId injected; embedded lines"),
("approvals","Approval","EMI maker-checker","approval service","Approvals","Request high EMI/waiver/foreclosure/cancel","Pending/detail routes","Approve/reject decisions","No delete route","Store, requestedBy/decidedBy User; refModel/refId polymorphic APP; tenantId injected"),
("notifications","Notification","EMI jobs","notify service","EMI reminders/work list","Reminder queue service","Worker processes queued notifications","Status sent/failed/skipped; message linkage","No delete route","Customer, EmiContract, EmiInstallment, Message, Store; tenantId injected"),
("inventoryitems","InventoryItem","EMI sales","sales/stock services","Stock","Stock intake API","Stock list/detail","Mark sold and link invoice","No delete route verified","Store, Product, Invoice, addedBy User; tenantId injected"),
("invoices","Invoice","EMI sales, WhatsApp billing","checkout/sales/invoice services","Invoices, InvoiceDetail, WhatsApp bill","Counter sale or confirmed WhatsApp draft","Invoice APIs, customer/order details","Payment/EMI/cancellation paths","Cancel state, not ordinary hard delete","Store, Customer, EmiContract, NbfcCase, Order, User; embedded snapshots and lines"),
("payments","Payment","EMI sales/dues","checkout/dues/postings services","Payments, EMI payment","Sale/EMI/due collection","Payment and receipt APIs","Settlement/reversal state","Reversal state; no delete route","Store, Invoice, EmiContract, Customer, User; embedded installment allocations; tenantId injected"),
("assistantrequests","AssistantRequest","assistant","assistant service/task executor","Chatbot, Admin Assistant","POST /api/assistant request","Poll/get request status routes","Processing/completion/error lifecycle","TTL expiresAt","taskResults embedded; no user ref declared"),
("assistantdays","AssistantDay","assistant","assistant stats","AdminAssistant stats","Upsert aggregate per day","Admin assistant stats endpoint","$inc rollup update","No direct delete route","No refs; keyed by date"),
("assistantstatuses","AssistantStatus","assistant","assistant stats","AdminAssistant status","Upsert singleton status","Admin assistant status endpoint","lastSuccess/lastError updates","No direct delete route","No refs; singleton key; embedded status snapshots"),
("reserved_emails","ReservedEmail","auth","auth service","No direct module","Account deletion reserves email","Registration duplicate guard","No ordinary update route","No ordinary delete route","previousUserId -> User; unique email"),
("system_incidents","Incident","System Guardian","incident/detection/recovery services","Incident Center, Incident Details","Guardian detection/error middleware","Guardian incident APIs","Acknowledge/assign/resolve/reopen paths","No hard delete route; recovery/status actions","shopId/userId/assignedTo -> User"),
("system_error_events","ErrorEvent","System Guardian","error middleware/incident service","Incident Details","Guardian captures safe error event","Incident detail/timeline APIs","Append-oriented; no update route","No delete route","incidentId -> Incident"),
("system_audit_logs","GuardianAuditLog","System Guardian","audit/recovery service","Audit Logs","Admin action audit append","Audit APIs","Append-only","No delete route","incidentId -> Incident; actorUserId -> User"),
("system_notifications","GuardianNotification","System Guardian","notification service","GuardianNotifications","Incident notification creation","Notification list APIs","Mark read updates readAt","No delete route","incidentId -> Incident; recipientUserId -> User optional"),
("system_health_checks","HealthCheck","System Guardian","health service","SystemHealth","Health check recorder","Health API reads","New check snapshot; no update API","Retention policy/runtime cleanup UNKNOWN","No refs; Mixed metadata"),
("whatsappInvoicePdfs.files","GridFS files","WhatsApp billing","GridFS storage service","Invoice download/preview","GridFS upload from bill worker","Download by fileId","GridFS metadata update","GridFS delete path where bill cleanup applies; verify handler","GridFS bucket file metadata; associated by fileId from WhatsAppBillJob"),
("whatsappInvoicePdfs.chunks","GridFS chunks","WhatsApp billing","MongoDB GridFS driver","No direct UI","GridFS upload writes chunks","GridFS streams chunks by file id","Immutable chunk writes","Removed with GridFS file delete","files_id -> whatsappInvoicePdfs.files._id; many chunks per file"),
]

def safe_id(name):
    return "C" + "".join(ch if ch.isalnum() else "_" for ch in name)

def build_mermaid(row):
    name, model, module, service, frontend, create, read, update, delete, refs = row
    ident = safe_id(name)
    return f'''%% Collection: {name}; model: {model}. API verbs are route-code evidence where named; UNKNOWN is explicit.
flowchart LR
  UI[Frontend: {frontend}] --> API[API / ingress: {module}]
  API --> S[Backend service: {service}]
  S --> C[MongoDB collection: {name}]
  Create[Create: {create}] --> S
  Read[Read: {read}] --> S
  Update[Update: {update}] --> S
  Delete[Delete: {delete}] --> S
  Refs[Relationship / embedded data: {refs}] -. references .-> C
  C -->|response or event| S
  S --> UI
  Source[Evidence: Mongoose model + route/service mapping; verify exact handler for UNKNOWN entries]:::note
  classDef note fill:#eef5ff,stroke:#5684c1,color:#172b4d
'''

COL.mkdir(parents=True, exist_ok=True)
for row in rows:
    (COL / (row[0].replace('.', '_') + '.mmd')).write_text(build_mermaid(row), encoding='utf-8')

# PDF output is a readable guide with actual vector diagrams, not a code printout.
styles = getSampleStyleSheet()
styles.add(ParagraphStyle(name="Title2", parent=styles["Title"], fontName="Helvetica-Bold", fontSize=25, leading=31, textColor=colors.HexColor("#123456"), alignment=TA_CENTER, spaceAfter=12))
styles.add(ParagraphStyle(name="Sub", parent=styles["Normal"], fontSize=10, leading=15, textColor=colors.HexColor("#566579"), alignment=TA_CENTER))
styles.add(ParagraphStyle(name="H1x", parent=styles["Heading1"], textColor=colors.HexColor("#123456"), spaceBefore=8, spaceAfter=7))
styles.add(ParagraphStyle(name="H2x", parent=styles["Heading2"], textColor=colors.HexColor("#23628a"), spaceBefore=7, spaceAfter=4))
styles.add(ParagraphStyle(name="Small", parent=styles["BodyText"], fontSize=8, leading=11))
styles.add(ParagraphStyle(name="Tiny", parent=styles["BodyText"], fontSize=6.6, leading=8))

class BoxDiagram(Flowable):
    """ReportLab vector flow diagram built from concise stage labels."""
    def __init__(self, labels, width=174*mm, height=76*mm, cols=3):
        super().__init__()
        self.labels, self.width, self.height, self.cols = labels, width, height, cols
        self.width, self.height = width, height
    def draw(self):
        c = self.canv
        n = len(self.labels); rows_n = (n + self.cols - 1)//self.cols
        cw = self.width/self.cols; rh = self.height/rows_n
        for i, label in enumerate(self.labels):
            r, col = divmod(i, self.cols)
            if r % 2: col = self.cols-1-col
            x, y = col*cw, self.height-(r+1)*rh
            bw, bh = cw-8*mm, min(17*mm, rh-8*mm)
            c.setFillColor(colors.HexColor("#f3f7fb" if i%2==0 else "#e6f1f7"))
            c.setStrokeColor(colors.HexColor("#4a7691")); c.roundRect(x+4*mm, y+(rh-bh)/2, bw, bh, 2*mm, fill=1, stroke=1)
            words=label.split(); lines=[]; line=""
            for w in words:
                nxt=(line+" "+w).strip()
                if stringWidth(nxt,"Helvetica",7.2)>bw-5*mm and line: lines.append(line); line=w
                else: line=nxt
            if line: lines.append(line)
            c.setFillColor(colors.HexColor("#16324a")); c.setFont("Helvetica",7.2)
            line_height=8.4
            yy=y+rh/2+(len(lines)-1)*line_height/2
            for ln in lines:
                c.drawCentredString(x+cw/2, yy, ln); yy-=line_height
            if i<n-1:
                nr, raw_col=divmod(i+1,self.cols)
                nc=self.cols-1-raw_col if nr%2 else raw_col
                sx=x+cw/2; sy=y+rh/2
                tx=nc*cw+cw/2; ty=self.height-(nr+0.5)*rh
                c.setStrokeColor(colors.HexColor("#75899a")); c.setFillColor(colors.HexColor("#75899a")); c.setLineWidth(.8)
                if nr==r:
                    direction=1 if tx>sx else -1
                    ex=tx-direction*(bw/2); ey=ty
                    sx_edge=sx+direction*(bw/2)
                    c.line(sx_edge,sy,ex,ey)
                    c.line(ex,ey,ex-direction*1.5*mm,ey+1*mm); c.line(ex,ey,ex-direction*1.5*mm,ey-1*mm)
                else:
                    ex=sx; ey=sy-bh/2
                    target_y=ty+bh/2
                    c.line(ex,ey,tx,target_y)
                    c.line(tx,target_y,tx-1*mm,target_y+1.5*mm); c.line(tx,target_y,tx+1*mm,target_y+1.5*mm)

class FlowChart(Flowable):
    """Larger process chart with explicit branches, decisions, and labeled arrows."""
    PALETTE = {
        "process": ("#eaf3fb", "#2d668d"), "decision": ("#fff4d6", "#b9821d"),
        "database": ("#e6f5ed", "#32825b"), "external": ("#f2edfb", "#7353a6"),
        "error": ("#fdecec", "#b64747"), "response": ("#e9f1f5", "#526d7c"),
    }
    def __init__(self, nodes, edges, width=174*mm, height=225*mm):
        super().__init__(); self.nodes=nodes; self.edges=edges; self.width=width; self.height=height
    def draw(self):
        c=self.canv; w=self.width/mm; h=self.height/mm
        bw,bh=48,18; dw,dh=38,25
        pos={n["id"]:(n["x"],n["y"]+32) for n in self.nodes}
        dims={n["id"]:((dw/2,dh/2) if n["kind"]=="decision" else (bw/2,bh/2)) for n in self.nodes}
        for edge in self.edges:
            x1,y1=pos[edge[0]]; x2,y2=pos[edge[1]]; dx=x2-x1; dy=y2-y1
            if not dx and not dy: continue
            hx1,hy1=dims[edge[0]]; hx2,hy2=dims[edge[1]]
            t1=min(hx1/abs(dx) if dx else 99,hy1/abs(dy) if dy else 99)
            t2=min(hx2/abs(dx) if dx else 99,hy2/abs(dy) if dy else 99)
            sx=(x1+dx*t1)*mm; sy=(y1+dy*t1)*mm
            ex=(x2-dx*t2)*mm; ey=(y2-dy*t2)*mm
            c.setStrokeColor(colors.HexColor("#71879a")); c.setFillColor(colors.HexColor("#71879a")); c.setLineWidth(.85)
            c.line(sx,sy,ex,ey)
            import math
            ang=math.atan2(ey-sy,ex-sx); al=2.3*mm
            c.line(ex,ey,ex-al*math.cos(ang-.48),ey-al*math.sin(ang-.48))
            c.line(ex,ey,ex-al*math.cos(ang+.48),ey-al*math.sin(ang+.48))
            label=edge[2] if len(edge)>2 else ""
            if label:
                mx=(sx+ex)/2; my=(sy+ey)/2
                c.setFont("Helvetica-Bold",6.2); tw=stringWidth(label,"Helvetica-Bold",6.2)
                c.setFillColor(colors.white); c.roundRect(mx-tw/2-2,my-1.3*mm,tw+4,7.2,1.7,fill=1,stroke=0)
                c.setFillColor(colors.HexColor("#43566a")); c.drawCentredString(mx,my,label)
        for n in self.nodes:
            x=n["x"]*mm; y=(n["y"]+32)*mm; kind=n["kind"]
            ww,hh=(dw*mm,dh*mm) if kind=="decision" else (bw*mm,bh*mm)
            fill,stroke=self.PALETTE[kind]; c.setFillColor(colors.HexColor(fill)); c.setStrokeColor(colors.HexColor(stroke)); c.setLineWidth(1)
            if kind=="decision":
                p=c.beginPath(); p.moveTo(x,y+hh/2); p.lineTo(x+ww/2,y); p.lineTo(x,y-hh/2); p.lineTo(x-ww/2,y); p.close(); c.drawPath(p,fill=1,stroke=1)
            elif kind=="response": c.ellipse(x-ww/2,y-hh/2,x+ww/2,y+hh/2,fill=1,stroke=1)
            else: c.roundRect(x-ww/2,y-hh/2,ww,hh,2.5*mm,fill=1,stroke=1)
            label=n["label"].split(); lines=[]; line=""; maxw=ww-8*mm
            for word in label:
                nxt=(line+" "+word).strip()
                if stringWidth(nxt,"Helvetica",7.1)>maxw and line: lines.append(line); line=word
                else: line=nxt
            if line: lines.append(line)
            c.setFont("Helvetica-Bold",7.1); c.setFillColor(colors.HexColor("#20384e"))
            lineh=8.4; yy=y+(len(lines)-1)*lineh/2-2.5
            for ln in lines[:3]: c.drawCentredString(x,yy,ln); yy-=lineh

def footer(canvas, doc):
    canvas.saveState(); w,h=doc.pagesize
    canvas.setStrokeColor(colors.HexColor("#ccd6df")); canvas.line(18*mm,14*mm,w-18*mm,14*mm)
    canvas.setFont("Helvetica",7); canvas.setFillColor(colors.HexColor("#657789"))
    canvas.drawString(18*mm,9*mm,"ChatShop AI | Source + runtime catalog audit | 2026-11-25")
    canvas.drawRightString(w-18*mm,9*mm,f"{doc.page}"); canvas.restoreState()

OUT.parent.mkdir(parents=True, exist_ok=True)
doc=SimpleDocTemplate(str(OUT), pagesize=A4, rightMargin=18*mm,leftMargin=18*mm,topMargin=18*mm,bottomMargin=21*mm,title="MongoDB and Application Visual Documentation",author="ChatShop AI source audit")
story=[]
story += [Spacer(1,35*mm),Paragraph("MongoDB & Application<br/>Visual Documentation",styles["Title2"]),Paragraph("ChatShop AI | Schema, relationships, API flows, access boundaries and runtime catalog",styles["Sub"]),Spacer(1,10*mm),Paragraph("Evidence snapshot: 25 November 2026",styles["Sub"]),Spacer(1,55*mm),Paragraph("Prepared from the checked-in backend/frontend source and a read-only collection catalog inspection of the configured local MongoDB database.",styles["Sub"]),PageBreak()]
story += [Paragraph("1. Scope and evidence",styles["H1x"]),Paragraph("The configured database whatsapp-automation was reachable at 127.0.0.1:27017. The read-only inspection captured collection names only; no user documents or live index metadata were sampled. Fields, Mongoose refs, declared indexes, route behavior and UI mappings come from this repository. MongoDB does not enforce foreign keys: refs are application-level ObjectId links. Where code uses an untyped identifier, the relationship is marked APP association or UNKNOWN.",styles["BodyText"]),Spacer(1,4*mm),Paragraph("Runtime inventory: 48 collections, including 46 named application collections plus the two GridFS bucket collections whatsappInvoicePdfs.files and whatsappInvoicePdfs.chunks. Collection names were confirmed against the database catalog.",styles["BodyText"]),Paragraph("Legend",styles["H2x"]),Paragraph("PK = _id. FK = Mongoose ref (not a database constraint). APP = code-level association without a declared ref. Embedded arrays/objects remain inside their parent document. Cardinality labels describe intended use and declared indexes, not referential integrity.",styles["BodyText"]),PageBreak()]

story += [Paragraph("2. Complete system architecture",styles["H1x"]),BoxDiagram(["React SPA: auth, CRM, billing, admin","Axios / Socket.IO","Nginx reverse proxy (deployment)","Express: security, rate limit, Guardian","Routes: auth, CRM, billing, EMI, admin","Controller / route handler","Domain services + Mongoose models","MongoDB whatsapp-automation","Redis + BullMQ workers (configured)","Meta / Razorpay / email / SMS / AI / Cloudinary"]),Paragraph("docker-compose.yml defines API, worker, Redis and Nginx. MongoDB is external to that Compose file. Worker/queue startup is controlled by environment configuration. Uploads may use local uploads, Cloudinary, and GridFS for WhatsApp invoice PDFs.",styles["Small"]),PageBreak()]

story += [Paragraph("3. Core ER and document shapes",styles["H1x"]),BoxDiagram(["users (_id; tenantId; role)","customers (userId)","conversations (userId, customerId)","messages (userId, customerId, replyTo)","products (userId)","orders (customerId; items[].productId)","invoices (storeId, customerId; lines[])","payments (invoiceId / contractId)","EMI contracts (invoiceId, customerId)","installments (contractId)","Guardian incidents -> events / logs / notifications"],cols=3),Paragraph("Main 1:N paths: User to owned customers/products/orders/messages; Customer to conversations/messages/orders; Conversation to messages by app association (conversationId has no schema ref); EMI contract to installments; Invoice to payments; Incident to error events, audit logs and notifications. Embedded M:N links appear in announcement recipients, staff role scopes, and order item product refs; there is no separate join collection. Embedded product/order/invoice lines remain inside parent documents.",styles["Small"]),Paragraph("Full Mermaid ER source is split by CRM, platform billing, EMI billing, and operations in diagrams/01-05. Per-collection flow sources are generated under diagrams/collections/.",styles["Small"]),PageBreak()]

story += [Paragraph("4. Authentication and authorization",styles["H1x"]),BoxDiagram(["Register API validates fields","User document and hashed password","Email / phone verification state","Login compares password","2FA challenge if enabled","JWT signed and returned","Bearer token verified by middleware","Role / admin level / EMI RBAC","Tenant and store query scope","Model operation and response"],cols=2),Paragraph("Passwords, verification hashes, reset hashes, two-factor secrets and channel access tokens are protected by select/serialization behavior in User.model.js. JWTs are not represented by a session collection in the declared schemas. Staff and admin routes have additional role and scope checks. Ref fields alone do not authorize data access.",styles["Small"]),PageBreak()]

story += [Paragraph("5. Messaging and commerce flows",styles["H1x"]),BoxDiagram(["Meta webhook + raw signature","Verify signature; reject invalid","Queue / idempotency handling","Resolve shop owner from channel config","Upsert Customer","Upsert Conversation","Insert Message","Update embedded lastMessage/unreadCount","Emit Socket.IO event to inbox"],cols=3),Spacer(1,3*mm),BoxDiagram(["Frontend product/order form","JWT + user scope","Read products/customer","Create order with embedded item snapshots","Counter sale creates Invoice","Record payment or EMI contract","Generate installments / journal postings","Update state and notify / respond"],cols=3),Paragraph("Important distinctions: messages.conversationId is an indexed ObjectId without a Mongoose ref; Product links in order items are optional refs and item data is also copied into the order. The retail Invoice model is separate from platform subscription invoices.",styles["Small"]),PageBreak()]

story += [Paragraph("6. Platform billing and EMI flow",styles["H1x"]),BoxDiagram(["Select versioned Plan","Create payment and invoice intent","Razorpay checkout / manual payment","Verify signed webhook + event id","Persist PaymentEvent idempotently","Update PlatformPayment / Invoice","Update User subscription and event history","For shop sale: invoice + payment","EMI contract and installments","Dues, journal, approval, reminders"],cols=2),Paragraph("PlatformBilling collections track what ChatShop charges a merchant. EMI sales/billing collections track what a shop charges its customers. Their money, invoices and payments are separate bounded modules. Issued platform invoices are guarded as immutable except for payment/state fields; EMI journal entries are insert-only and corrected by reversal entries.",styles["Small"]),PageBreak()]

story += [Paragraph("7. System Guardian, background jobs and consistency",styles["H1x"]),BoxDiagram(["API error / health check","Guardian detection and fingerprint","system_incidents","system_error_events","system_audit_logs","system_notifications","Admin recovery action","Append audit result"],cols=2),Spacer(1,3*mm),Paragraph("Queue and consistency controls evidenced in code include Redis/BullMQ workers, durable WhatsApp webhook/bill job documents and leases, unique idempotency keys, TTL indexes, Mongo counters, status transitions, soft deletion for CRM messages, and tenantScope query hooks for EMI business models. MongoDB multi-document transaction usage was not inferred unless a service explicitly uses it. Background queue diagrams are in diagrams/16-jobs-consistency.mmd.",styles["Small"]),PageBreak()]

def workflow_page(title, subtitle, nodes, edges, note):
    story.extend([Paragraph(title,styles["H1x"]),Paragraph(subtitle,styles["Small"]),Spacer(1,2*mm),FlowChart(nodes,edges),Spacer(1,2*mm),Paragraph(note,styles["Small"]),PageBreak()])

workflow_page("Detailed flow A. Registration and verification","Public API validation, persistence, verification state, and failure exits.",[
 {"id":"form","label":"Registration form","x":87,"y":180,"kind":"external"}, {"id":"post","label":"POST /api/auth/register","x":87,"y":154,"kind":"process"}, {"id":"valid","label":"Required fields valid?","x":87,"y":126,"kind":"decision"}, {"id":"bad","label":"400 validation response","x":31,"y":99,"kind":"error"}, {"id":"email","label":"Email already used or reserved?","x":139,"y":99,"kind":"decision"}, {"id":"conflict","label":"409 conflict response","x":139,"y":69,"kind":"error"}, {"id":"create","label":"Hash password; create users document","x":65,"y":69,"kind":"database"}, {"id":"send","label":"Send email / phone verification","x":65,"y":38,"kind":"external"}, {"id":"verify","label":"Verify token or 6-digit code","x":139,"y":38,"kind":"process"}, {"id":"verified","label":"Code valid and unexpired?","x":87,"y":13,"kind":"decision"}, {"id":"badcode","label":"Verification rejected","x":31,"y":13,"kind":"error"}, {"id":"done","label":"Set verified state; return response","x":139,"y":13,"kind":"response"},
],[ ("form","post"),("post","valid"),("valid","bad","No"),("valid","email","Yes"),("email","conflict","Duplicate"),("email","create","Available"),("create","send"),("send","verify"),("verify","verified"),("verified","badcode","No"),("verified","done","Yes") ],"Stored verification hashes and expiry fields live on users. Password and verification secrets are removed from serialized user data.")

workflow_page("Detailed flow B. Login, JWT, and authorization","Login response paths plus protected request checks used by backend middleware.",[
 {"id":"login","label":"Login form submits email and password","x":87,"y":180,"kind":"external"}, {"id":"route","label":"POST /api/auth/login","x":87,"y":154,"kind":"process"}, {"id":"lookup","label":"Find users document; select password","x":87,"y":127,"kind":"database"}, {"id":"match","label":"Password matches?","x":87,"y":101,"kind":"decision"}, {"id":"reject","label":"Reject with safe auth error","x":31,"y":75,"kind":"error"}, {"id":"account","label":"Verified, approved, active?","x":139,"y":75,"kind":"decision"}, {"id":"block","label":"Verification / approval response","x":139,"y":46,"kind":"error"}, {"id":"twofa","label":"2FA enabled?","x":87,"y":46,"kind":"decision"}, {"id":"code","label":"Verify TOTP challenge","x":31,"y":19,"kind":"process"}, {"id":"token","label":"Sign JWT and sanitize user","x":139,"y":19,"kind":"process"},
],[ ("login","route"),("route","lookup"),("lookup","match"),("match","reject","No"),("match","account","Yes"),("account","block","No"),("account","twofa","Yes"),("twofa","code","Yes"),("twofa","token","No"),("code","token","Valid") ],"Protected requests verify token signature and expiry, apply configured invalidation checks, then enforce admin or EMI role and tenant/store scope.")

workflow_page("Detailed flow C. Incoming channel message","Webhook signature check through MongoDB persistence and real-time inbox update.",[
 {"id":"meta","label":"Meta sends channel webhook","x":87,"y":180,"kind":"external"}, {"id":"sig","label":"Verify signature on raw body","x":87,"y":157,"kind":"decision"}, {"id":"deny","label":"Reject invalid signature","x":31,"y":130,"kind":"error"}, {"id":"parse","label":"Parse event; deduplicate / queue","x":139,"y":130,"kind":"process"}, {"id":"worker","label":"Worker claims job / lease","x":139,"y":105,"kind":"database"}, {"id":"owner","label":"Resolve shop from channel config","x":87,"y":81,"kind":"database"}, {"id":"customer","label":"Upsert customers document","x":31,"y":56,"kind":"database"}, {"id":"conversation","label":"Upsert conversation by shop, customer, platform","x":87,"y":32,"kind":"database"}, {"id":"message","label":"Insert message; update lastMessage / unreadCount","x":139,"y":12,"kind":"database"}, {"id":"socket","label":"Emit Socket.IO inbox event","x":31,"y":12,"kind":"response"},
],[ ("meta","sig"),("sig","deny","Invalid"),("sig","parse","Valid"),("parse","worker"),("worker","owner"),("owner","customer"),("customer","conversation"),("conversation","message"),("message","socket") ],"messages.conversationId is an application association without a Mongoose ref. Webhook acknowledgement can precede queued processing; workers apply retry and lease behavior.")

workflow_page("Detailed flow D. EMI sale and payment","Validation, tenant/store scope, conditional MongoDB transaction, and ledger posting.",[
 {"id":"staff","label":"Owner or staff submits sale","x":87,"y":180,"kind":"external"}, {"id":"auth","label":"JWT + EMI role + tenant/store scope","x":87,"y":155,"kind":"process"}, {"id":"validate","label":"Validate payload and stock","x":87,"y":129,"kind":"process"}, {"id":"replica","label":"Replica set supports transactions?","x":87,"y":101,"kind":"decision"}, {"id":"fallback","label":"Standalone fallback: no atomic rollback","x":31,"y":72,"kind":"error"}, {"id":"session","label":"Start session; allocate Counter sequence","x":139,"y":72,"kind":"database"}, {"id":"records","label":"Write Invoice + Payment or EMI contract + installments","x":87,"y":45,"kind":"database"}, {"id":"ledger","label":"Insert JournalEntry rows","x":87,"y":20,"kind":"database"}, {"id":"finish","label":"Commit when session exists; return result","x":139,"y":20,"kind":"response"},
],[ ("staff","auth"),("auth","validate"),("validate","replica"),("replica","fallback","No"),("replica","session","Yes"),("fallback","records"),("session","records"),("records","ledger"),("ledger","finish") ],"The helper checks replica-set support. With a replica set it passes a session to withTransaction; on standalone MongoDB it runs without transaction rollback.")

workflow_page("Detailed flow E. Subscription billing webhook","Checkout, signed gateway event, idempotent reconciliation, and subscription update.",[
 {"id":"owner","label":"Shop owner selects plan and interval","x":87,"y":180,"kind":"external"}, {"id":"checkout","label":"POST /api/subscriptions/checkout","x":87,"y":155,"kind":"process"}, {"id":"intent","label":"Read plans; create payment / invoice intent","x":87,"y":128,"kind":"database"}, {"id":"gateway","label":"Razorpay checkout","x":87,"y":101,"kind":"external"}, {"id":"hook","label":"POST /api/webhooks/razorpay","x":87,"y":74,"kind":"process"}, {"id":"signature","label":"Signature valid?","x":87,"y":47,"kind":"decision"}, {"id":"reject","label":"Reject; do not reconcile","x":31,"y":20,"kind":"error"}, {"id":"dedupe","label":"Deduplicate gateway + eventId","x":139,"y":20,"kind":"database"}, {"id":"update","label":"Update payment, invoice, subscription; append event","x":87,"y":13,"kind":"database"},
],[ ("owner","checkout"),("checkout","intent"),("intent","gateway"),("gateway","hook"),("hook","signature"),("signature","reject","Invalid"),("signature","dedupe","Valid"),("dedupe","update") ],"Platform billing tracks what ChatShop charges merchants; EMI billing tracks what shops charge customers. Plan code/version are stored as values, and payment events are deduplicated by gateway and event ID.")

workflow_page("Detailed flow F. User profile and channel settings","Profile read/write path with authenticated identity, role gates, and safe serialization.",[
 {"id":"settings","label":"User opens Settings or Profile page","x":87,"y":180,"kind":"external"}, {"id":"get","label":"GET /api/users/profile","x":87,"y":154,"kind":"process"}, {"id":"protect","label":"Verify bearer JWT; attach req.user","x":87,"y":128,"kind":"process"}, {"id":"load","label":"Read users by authenticated _id","x":87,"y":102,"kind":"database"}, {"id":"safe","label":"Return sanitized profile JSON","x":87,"y":76,"kind":"response"}, {"id":"edit","label":"Save profile / business / channel config","x":87,"y":50,"kind":"external"}, {"id":"gate","label":"Owner/admin gate and field validation","x":87,"y":24,"kind":"decision"}, {"id":"save","label":"Save allowed fields to users","x":139,"y":24,"kind":"database"}, {"id":"secret","label":"Strip passwords, OTPs, 2FA and access tokens","x":139,"y":-2,"kind":"process"}, {"id":"return","label":"Return updated safe profile","x":65,"y":-2,"kind":"response"},
],[ ("settings","get"),("get","protect"),("protect","load"),("load","safe"),("safe","edit"),("edit","gate"),("gate","save","Allowed"),("save","secret"),("secret","return") ],"Profile and channel configuration are embedded in users. Route-specific gates apply to password, account deletion, 2FA, and admin-owned fields; no separate profile collection exists.")

workflow_page("Detailed flow G. Backend request and error lifecycle","Shared request middleware, route handling, data access, and Guardian error recording.",[
 {"id":"client","label":"Frontend request or signed webhook","x":87,"y":180,"kind":"external"}, {"id":"common","label":"Helmet / CORS / JSON / rate limit","x":87,"y":155,"kind":"process"}, {"id":"monitor","label":"Guardian request ID and timing","x":87,"y":130,"kind":"process"}, {"id":"route","label":"Route exists?","x":87,"y":104,"kind":"decision"}, {"id":"notfound","label":"404 JSON response","x":31,"y":77,"kind":"error"}, {"id":"auth","label":"JWT, role, validation, scope checks","x":139,"y":77,"kind":"process"}, {"id":"handler","label":"Controller / service operation","x":139,"y":51,"kind":"process"}, {"id":"db","label":"Mongoose query or write","x":139,"y":25,"kind":"database"}, {"id":"ok","label":"Serialize and return response","x":65,"y":25,"kind":"response"}, {"id":"error","label":"Unhandled 5xx?","x":87,"y":2,"kind":"decision"}, {"id":"record","label":"Record incident and error event","x":31,"y":-23,"kind":"database"}, {"id":"safeerr","label":"Safe error JSON + request ID","x":139,"y":-23,"kind":"response"},
],[ ("client","common"),("common","monitor"),("monitor","route"),("route","notfound","No"),("route","auth","Yes"),("auth","handler"),("handler","db"),("db","ok","Success"),("db","error","Failure"),("error","record","Yes"),("error","safeerr","Mapped 4xx") ],"Guardian captures request context for unhandled server errors. Validation/auth failures remain client errors; the error middleware returns safe responses and does not expose raw secrets or stack data.")

story.append(Paragraph("8. Collection catalog",styles["H1x"]))
story.append(Paragraph("The table lists all runtime catalog entries and their owning model/service family. See README.md and each Mermaid collection file for route and frontend mapping, relationship notes, and CRUD evidence. Unknown verbs are intentionally identified rather than presumed.",styles["Small"]))
for chunk_i in range(0,len(rows),16):
    data=[["Collection","Model / family","API/service","Frontend or caller"]]
    for r in rows[chunk_i:chunk_i+16]: data.append([r[0],r[1],r[2]+" / "+r[3],r[4]])
    t=Table(data,colWidths=[37*mm,30*mm,63*mm,42*mm],repeatRows=1)
    t.setStyle(TableStyle([("BACKGROUND",(0,0),(-1,0),colors.HexColor("#123456")),("TEXTCOLOR",(0,0),(-1,0),colors.white),("FONTNAME",(0,0),(-1,0),"Helvetica-Bold"),("FONTSIZE",(0,0),(-1,-1),6.4),("LEADING",(0,0),(-1,-1),8),("VALIGN",(0,0),(-1,-1),"TOP"),("GRID",(0,0),(-1,-1),.25,colors.HexColor("#c9d5df")),("ROWBACKGROUNDS",(0,1),(-1,-1),[colors.white,colors.HexColor("#f3f7fa")]),("LEFTPADDING",(0,0),(-1,-1),3),("RIGHTPADDING",(0,0),(-1,-1),3),("TOPPADDING",(0,0),(-1,-1),3),("BOTTOMPADDING",(0,0),(-1,-1),3)]))
    story.append(t)
    if chunk_i+16 < len(rows): story.append(PageBreak())
story += [PageBreak(),Paragraph("9. Per-collection CRUD and data ingress/egress",styles["H1x"]),Paragraph("Route labels below come from checked-in router declarations when directly mapped. Webhook, worker, seed, or scheduled paths are identified as non-frontend writes. 'No route found' and UNKNOWN distinguish an absent API path from an unverified behavior. See diagrams/collections for the visual path and reference summary for each collection.",styles["Small"]),Spacer(1,2*mm)]
crud_style=ParagraphStyle("CRUDCell",parent=styles["Tiny"],fontSize=6.2,leading=7.2)
crud_header=[Paragraph(x,ParagraphStyle("CRUDHead",parent=crud_style,textColor=colors.white,fontName="Helvetica-Bold")) for x in ["Collection","Create / ingest","Read / list","Update","Delete / retention"]]
for chunk_i in range(0,len(rows),8):
    data=[crud_header]
    for r in rows[chunk_i:chunk_i+8]:
        data.append([Paragraph(str(v),crud_style) for v in [r[0],r[5],r[6],r[7],r[8]]])
    t=Table(data,colWidths=[30*mm,36*mm,36*mm,36*mm,36*mm],repeatRows=1)
    t.setStyle(TableStyle([("BACKGROUND",(0,0),(-1,0),colors.HexColor("#123456")),("VALIGN",(0,0),(-1,-1),"TOP"),("GRID",(0,0),(-1,-1),.25,colors.HexColor("#c9d5df")),("ROWBACKGROUNDS",(0,1),(-1,-1),[colors.white,colors.HexColor("#f3f7fa")]),("LEFTPADDING",(0,0),(-1,-1),3),("RIGHTPADDING",(0,0),(-1,-1),3),("TOPPADDING",(0,0),(-1,-1),3),("BOTTOMPADDING",(0,0),(-1,-1),3)]))
    story.append(t)
    if chunk_i+8 < len(rows): story.append(PageBreak())
story += [PageBreak(),Paragraph("10. API and frontend module map",styles["H1x"]),Paragraph("Auth: /api/auth -> users and reserved_emails; Register/Login/Verify/Reset pages. Profile: /api/users -> users; Settings pages. Customer: /api/customers -> customers/internalnotes; Customers and CustomerDrawer. Inbox: /api/conversations + /api/messages -> conversations/messages; Messages feature. Catalog: /api/products -> products; Products/NewSale. Commerce: /api/orders -> orders plus EMI bridge; Orders/OrderDrawer. Platform billing: /api/subscriptions, /api/webhooks, billing admin -> platform billing models; PlanBilling/admin billing. EMI: /api/emi -> tenant, store, sales, finance and notification models; Billing pages. Assistant: /api/assistant and /api/admin/assistant -> request and stats models; Chatbot/AdminAssistant. Guardian: /api/admin/guardian -> system_* models; health, incident, audit and notification pages.",styles["BodyText"]),Paragraph("For every collection, its Mermaid flow file shows create/read/update/delete access, service ownership, related collections and frontend/caller. API verb labels use route-level evidence when directly inspected. For queue, aggregate, or model-only collections, non-HTTP lifecycle paths are named and unavailable verbs are UNKNOWN or N/A.",styles["BodyText"]),Spacer(1,4*mm),Paragraph("11. Deliverable source files",styles["H1x"]),Paragraph("This PDF is accompanied by docs/visual-documentation/README.md, 25 grouped Mermaid source diagrams, and one Mermaid collection flowchart for each runtime collection. Existing DATABASE_ARCHITECTURE_DESIGN.md provides the original detailed schema, index and RBAC narrative for the core inventory and should be cross-checked against current model code when fields evolve.",styles["BodyText"])]

doc.build(story,onFirstPage=footer,onLaterPages=footer)
print(f"Created {len(rows)} collection flow diagrams and {OUT}")
