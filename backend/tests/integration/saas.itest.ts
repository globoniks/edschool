import { createHmac } from 'crypto';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  TEST_DB, destroySchool, login, makeSchool, prisma, startServer, type Api, type School,
} from './harness.js';

const DAY = 86_400_000;
const hmac = (data: string, secret: string) => createHmac('sha256', secret).update(data).digest('hex');

type Payment = { id: string; order_id: string; amount: number; currency: string; status: string; method: string };

/** Stands in for Razorpay and MSG91: no test may reach the real ones. */
class Providers {
  server!: Server;
  orders = new Map<string, { amount: number; payments: Payment[] }>();
  sent: { path: string; body: any; authkey?: string }[] = [];
  msg91: { status: number; body: unknown } | 'silent' = { status: 200, body: { type: 'success', message: 'req-1' } };
  private n = 0;

  async start() {
    this.server = createServer(async (req, res) => {
      let text = '';
      for await (const chunk of req) text += chunk;
      const body = text ? JSON.parse(text) : undefined;
      const reply = (status: number, data: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(data));
      };
      const url = req.url!;
      if (url.startsWith('/msg91')) {
        this.sent.push({ path: url.slice(6), body, authkey: req.headers.authkey as string });
        return this.msg91 === 'silent' ? req.socket.destroy() : reply(this.msg91.status, this.msg91.body);
      }
      const auth = Buffer.from((req.headers.authorization ?? '').slice(6), 'base64').toString();
      if (!auth.endsWith(':good-secret')) return reply(401, { error: { description: 'Authentication failed' } });
      if (url === '/rzp/orders' && req.method === 'POST') {
        const id = `order_${Date.now()}_${++this.n}`;
        this.orders.set(id, { amount: body.amount, payments: [] });
        return reply(200, { id, ...body });
      }
      if (url.startsWith('/rzp/orders?')) return reply(200, { items: [] });
      const of = url.match(/^\/rzp\/orders\/(.+)\/payments$/);
      if (of) return reply(200, { items: this.orders.get(of[1])?.payments ?? [] });
      const capture = url.match(/^\/rzp\/payments\/(.+)\/capture$/);
      if (capture) {
        const p = [...this.orders.values()].flatMap((o) => o.payments).find((x) => x.id === capture[1])!;
        p.status = 'captured';
        return reply(200, p);
      }
      reply(404, {});
    });
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  /** The customer pays at Razorpay; our server has not been told yet. */
  pay(orderId: string, over: Partial<Payment> = {}): Payment {
    const order = this.orders.get(orderId)!;
    const p = {
      id: `pay_${Date.now()}_${++this.n}`, order_id: orderId, amount: order.amount,
      currency: 'INR', status: 'captured', method: 'upi', ...over,
    };
    order.payments.push(p);
    return p;
  }
}

describe.skipIf(!TEST_DB)('payments, plans and paid messages', () => {
  const providers = new Providers();
  let api: Api, base: string, stop: () => void;
  let a: School, b: School;
  let admin: string, otherAdmin: string, parent: string, otherParent: string, teacher: string, hr: string, root: string;
  let webhookSecret: string;

  const webhook = async (path: string, body: unknown, headers: Record<string, string>) =>
    (await fetch(`${base}/api/webhooks${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
    })).status;
  const captured = (p: Payment) => ({ event: 'payment.captured', payload: { payment: { entity: p } } });
  const rzpHook = (path: string, body: unknown, secret: string) =>
    webhook(`/razorpay/${path}`, body, { 'X-Razorpay-Signature': hmac(JSON.stringify(body), secret) });
  const newFee = (amount = 1000, amountPaid = 0, studentId = a.student.id) =>
    prisma.feePayment.create({
      data: {
        studentId, feeStructureId: a.feeStructure.id, amount, finalAmount: amount, amountPaid,
        status: amountPaid ? 'PARTIAL' : 'PENDING', dueDate: new Date(Date.now() - 10 * DAY),
        receiptNumber: `R-${Math.random()}`,
      },
    });
  const order = async (feePaymentId: string, as = parent) =>
    api('POST', '/online-payments/orders', { as, body: { feePaymentId } });
  const verify = (p: Payment, as = parent, signature = hmac(`${p.order_id}|${p.id}`, 'good-secret')) =>
    api('POST', '/online-payments/verify', { as, body: { orderId: p.order_id, paymentId: p.id, signature } });
  const feeNow = (id: string) => prisma.feePayment.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    const url = await providers.start();
    [a, b] = await Promise.all([makeSchool('sa'), makeSchool('sb')]);
    await prisma.user.update({ where: { id: b.hrUser.id }, data: { role: 'SUPER_ADMIN' } });
    ({ api, base, stop } = await startServer({
      RAZORPAY_API_BASE: `${url}/rzp`, MSG91_API_BASE: `${url}/msg91`,
      SETTINGS_ENCRYPTION_KEY: 'an-encryption-key-for-tests-only-0123456789',
      RAZORPAY_KEY_ID: 'rzp_test_platform', RAZORPAY_KEY_SECRET: 'good-secret', RAZORPAY_WEBHOOK_SECRET: 'platform-hook',
      MSG91_AUTH_KEY: 'msg-key', MSG91_WEBHOOK_TOKEN: 'msg-token', MSG91_WHATSAPP_NUMBER: '919999999999',
      MSG91_WHATSAPP_NAMESPACE: 'ns', MSG91_WHATSAPP_FEE_TEMPLATE: 'fee_due', MSG91_SMS_FEE_TEMPLATE_ID: 'sms1',
    }));
    [admin, otherAdmin, parent, otherParent, teacher, hr, root] = await Promise.all(
      [a.admin, b.admin, a.parentUser, a.otherParentUser, a.teacherUser, a.hrUser, b.hrUser].map((u) => login(api, u.email))
    );
  }, 60_000);

  afterAll(async () => {
    stop?.();
    providers.server?.close();
    await destroySchool(a);
    await destroySchool(b);
    await prisma.plan.deleteMany({ where: { name: { endsWith: a.id } } });
    await prisma.$disconnect();
  });

  it('is closed to the wrong roles', async () => {
    for (const as of [parent, teacher, hr]) {
      for (const url of ['/payment-settings', '/billing', '/platform/schools', '/platform/plans', '/online-payments']) {
        expect((await api('GET', url, { as })).status, url).toBe(403);
      }
    }
    for (const url of ['/platform/schools', '/platform/plans']) expect((await api('GET', url, { as: admin })).status).toBe(403);
    expect((await api('POST', '/platform/schools', { as: admin, body: {} })).status).toBe(403);
    expect((await api('PUT', `/platform/schools/${a.schoolId}/subscription`, { as: admin, body: {} })).status).toBe(403);
    expect((await api('POST', '/online-payments/orders', { as: admin, body: { feePaymentId: 'x' } })).status).toBe(403);
  });

  it('lets two schools use the same numbers, but not one school twice', async () => {
    const student = { firstName: 'S', lastName: 'S', dateOfBirth: '2015-01-01', gender: 'Female', admissionNumber: '001' };
    const make = async (as: string, s: School) => [
      await api('POST', '/students', { as, body: { ...student, classId: s.cls.id } }),
      await api('POST', '/teachers', { as, body: { firstName: 'T', lastName: 'T', employeeId: 'E1' } }),
      await api('POST', '/drivers', { as, body: { firstName: 'D', lastName: 'D', employeeId: 'E1', phone: '9845000001', licenseNumber: 'KA01', licenseType: 'HMV', licenseExpiry: '2030-01-01' } }),
      await api('POST', '/tags', { as, body: { name: 'Librarian', slug: `LIB_${a.id.replace(/\W/g, '')}`, type: 'SUB_ADMIN', permissions: [] } }),
    ];
    const [first, second] = [await make(admin, a), await make(otherAdmin, b)];
    expect(first.map((r) => r.status), first.map((r) => r.text).join()).toEqual([201, 201, 201, 201]);
    expect(second.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    for (const r of await make(admin, a)) expect([400, 409]).toContain(r.status);

    // One phone number, a child in each school: two parent records, neither visible to the other school.
    const parentBody = (studentId: string) => ({ studentId, firstName: 'Mo', lastName: 'M', phone: '9845000002' });
    const pa = await api('POST', '/parents', { as: admin, body: parentBody(a.student.id) });
    const pb = await api('POST', '/parents', { as: otherAdmin, body: parentBody(b.student.id) });
    const again = await api('POST', '/parents', { as: admin, body: parentBody(a.classmate.id) });
    expect([pa.status, pb.status, again.status], pa.text + pb.text).toEqual([201, 201, 200]);
    const rows = await prisma.parent.findMany({
      where: { phone: '9845000002', schoolId: { in: [a.schoolId, b.schoolId] } },
      include: { students: true },
    });
    expect(rows.map((r) => [r.schoolId === a.schoolId, r.students.length]).sort()).toEqual([[false, 1], [true, 2]]);
  });

  it('connects a Razorpay account without ever giving the secret back', async () => {
    const fee = await newFee();
    expect((await order(fee.id)).status).toBe(409);
    const put = (body: unknown) => api('PUT', '/payment-settings', { as: admin, body });
    expect((await put({ enabled: true })).status).toBe(400);
    expect((await put({ keyId: 'rzp_test_a' })).status).toBe(400);
    expect((await put({ keyId: 'rzp_test_a', keySecret: 'wrong' })).status).toBe(422);
    const saved = await put({ keyId: 'rzp_test_a', keySecret: 'good-secret' });
    expect(saved.status).toBe(200);
    expect(saved.text).not.toContain('good-secret');
    webhookSecret = saved.body.webhookSecret;

    const row = await prisma.schoolPaymentAccount.findUniqueOrThrow({ where: { schoolId: a.schoolId } });
    expect(JSON.stringify(row)).not.toContain('good-secret');
    expect(JSON.stringify(row)).not.toContain(webhookSecret);
    // Entering new keys keeps the webhook secret already pasted into Razorpay.
    expect((await put({ keyId: 'rzp_test_a', keySecret: 'good-secret' })).body.webhookSecret).toBe(webhookSecret);
    expect((await api('GET', '/online-payments/config', { as: parent })).body).toEqual({ enabled: true });
    expect((await api('GET', '/online-payments/config', { as: otherAdmin })).body).toEqual({ enabled: false });
  });

  describe('paying a fee', () => {
    it('charges the balance and credits it once, however often it is reported', async () => {
      const fee = await newFee(1000.5, 200);
      const o = await order(fee.id);
      expect(o.status).toBe(201);
      expect(o.body.amountPaise).toBe(80050);
      expect((await order(fee.id)).body.orderId).toBe(o.body.orderId);

      const p = providers.pay(o.body.orderId);
      const results = await Promise.all([
        verify(p), verify(p),
        rzpHook(a.schoolId, captured(p), webhookSecret), rzpHook(a.schoolId, captured(p), webhookSecret),
      ]);
      expect(results.map((r) => (typeof r === 'number' ? r : r.body.status))).toEqual(['PAID', 'PAID', 200, 200]);
      expect(await feeNow(fee.id)).toMatchObject({
        amountPaid: 1000.5, status: 'PAID', transactionId: p.id, paymentMethod: 'Online (upi)',
      });
      expect(await prisma.auditLog.count({ where: { entityId: fee.id, action: 'fee_payment.online' } })).toBe(1);
      expect((await order(fee.id)).status).toBe(409);
    });

    it('refuses forged confirmations', async () => {
      const fee = await newFee();
      const { orderId } = (await order(fee.id)).body;
      const fake = { id: 'pay_fake', order_id: orderId, amount: 100000, currency: 'INR', status: 'captured', method: 'upi' };
      expect((await verify(fake, parent, 'f'.repeat(64))).status).toBe(400);
      // Correctly signed, but Razorpay has no such payment.
      expect((await verify(fake)).body.status).toBe('CREATED');
      expect(await rzpHook(a.schoolId, captured(fake), 'guess')).toBe(400);
      expect(await webhook(`/razorpay/${a.schoolId}`, captured(fake), {})).toBe(400);
      expect(await rzpHook('no-such-school', captured(fake), '')).toBe(400);
      expect((await feeNow(fee.id)).amountPaid).toBe(0);
    });

    it("keeps to the parent's own children and the school's own orders", async () => {
      const fee = await newFee();
      expect((await order(fee.id, otherParent)).status).toBe(404);
      const { orderId } = (await order(fee.id)).body;
      const p = providers.pay(orderId);
      expect((await verify(p, otherParent)).status).toBe(404);

      // School B, holding a valid secret of its own, cannot touch school A's order.
      const mine = await api('PUT', '/payment-settings', { as: otherAdmin, body: { keyId: 'rzp_test_b', keySecret: 'good-secret' } });
      expect(await rzpHook(b.schoolId, captured(p), mine.body.webhookSecret)).toBe(200);
      expect((await feeNow(fee.id)).amountPaid).toBe(0);
      const row = await prisma.gatewayOrder.findUniqueOrThrow({ where: { orderId } });
      expect((await api('POST', `/online-payments/${row.id}/check`, { as: otherAdmin })).status).toBe(404);
      // Finance at the right school can look it up when no confirmation ever came.
      expect((await api('POST', `/online-payments/${row.id}/check`, { as: admin })).body.status).toBe('PAID');
      expect((await feeNow(fee.id)).status).toBe('PAID');
    });

    it('does not ask for money again when the first payment was never reported', async () => {
      const fee = await newFee();
      providers.pay((await order(fee.id)).body.orderId);
      expect((await order(fee.id)).body).toEqual({ settled: 'PAID' });
      expect((await feeNow(fee.id)).amountPaid).toBe(1000);
    });

    it('claims a payment that was authorised but not captured', async () => {
      const fee = await newFee();
      const p = providers.pay((await order(fee.id)).body.orderId, { status: 'authorized' });
      expect((await verify(p)).body.status).toBe('PAID');
    });

    it('sets money aside for review when cash was taken meanwhile', async () => {
      const fee = await newFee();
      const p = providers.pay((await order(fee.id)).body.orderId);
      expect((await api('PATCH', `/fees/payments/${fee.id}`, { as: admin, body: { receive: 400 } })).status).toBe(200);
      expect((await verify(p)).body.status).toBe('REVIEW');
      expect((await feeNow(fee.id)).amountPaid).toBe(400);

      const [first] = (await api('GET', '/online-payments', { as: admin })).body;
      expect(first).toMatchObject({ status: 'REVIEW', gatewayPaymentId: p.id });
      const resolve = () => api('POST', `/online-payments/${first.id}/resolve`, { as: admin, body: { note: 'Refunded' } });
      expect((await Promise.all([resolve(), resolve()])).map((r) => r.status).sort()).toEqual([200, 409]);
    });

    it('never loses a receipt when cash and an online payment land together', async () => {
      const fee = await newFee(1000);
      const p = providers.pay((await order(fee.id)).body.orderId);
      const [online, cash] = await Promise.all([
        verify(p), api('PATCH', `/fees/payments/${fee.id}`, { as: admin, body: { receive: 300 } }),
      ]);
      const { amountPaid } = await feeNow(fee.id);
      if (online.body.status === 'PAID') {
        expect(cash.status).toBeGreaterThanOrEqual(400);
        expect(amountPaid).toBe(1000);
      } else {
        expect([online.body.status, cash.status, amountPaid]).toEqual(['REVIEW', 200, 300]);
      }
    });
  });

  describe('plans', () => {
    const today = () => new Date(`${new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)}T00:00:00Z`).getTime();
    let planId: string;

    it('lets the platform define a plan and onboard a school on trial', async () => {
      const made = await api('POST', '/platform/plans', {
        as: root,
        body: { name: `Basic ${a.id}`, pricePaise: 299900, interval: 'YEARLY', messagesIncluded: 3, studentLimit: 500 },
      });
      expect(made.status).toBe(201);
      planId = made.body.id;
      const body = {
        name: 'New School', code: `NEW-${a.id}`, planId, trialDays: 30,
        admin: { firstName: 'Nia', lastName: 'Rao', email: `nia@${a.id}.test`, phone: '' },
      };
      const results = await Promise.all([1, 2].map(() => api('POST', '/platform/schools', { as: root, body })));
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const { login: issued, school } = results.find((r) => r.status === 201)!.body;
      const nia = await login(api, issued.loginEmail, issued.temporaryPassword);
      // A temporary password has to be changed before anything else opens.
      const own = await api('GET', '/billing', { as: nia });
      if (own.status === 200) expect(own.body.status).toBe('TRIAL');
      const listed = (await api('GET', '/platform/schools', { as: root })).body.find((s: any) => s.id === school.id);
      expect(listed).toMatchObject({ status: 'TRIAL', students: 0 });
      expect(new Date(listed.paidUntil).getTime()).toBe(today() + 29 * DAY);
      await prisma.school.delete({ where: { id: school.id } });
    });

    it('extends the plan once per payment and keeps days already paid for', async () => {
      expect((await api('GET', '/billing', { as: admin })).body.status).toBe('NONE');
      const plus = (years: number) => { const d = new Date(today()); d.setUTCFullYear(d.getUTCFullYear() + years); return d.getTime(); };
      for (const years of [1, 2]) {
        const o = await api('POST', '/billing/orders', { as: admin, body: { planId } });
        expect(o.body.amountPaise).toBe(299900);
        const p = providers.pay(o.body.orderId);
        const signature = hmac(`${p.order_id}|${p.id}`, 'good-secret');
        await Promise.all([
          api('POST', '/billing/verify', { as: admin, body: { orderId: p.order_id, paymentId: p.id, signature } }),
          rzpHook('platform', captured(p), 'platform-hook'),
          rzpHook('platform', captured(p), 'platform-hook'),
        ]);
        const { body } = await api('GET', '/billing', { as: admin });
        expect(body.status).toBe('ACTIVE');
        expect(new Date(body.paidUntil).getTime()).toBe(plus(years));
      }
    });

    it('charges a per-student plan for the students a school has, and at least its minimum', async () => {
      const made = await api('POST', '/platform/plans', {
        as: root,
        body: { name: `Each ${a.id}`, pricePaise: 18000, interval: 'YEARLY', perStudent: true, minStudents: 2, messagesIncluded: 5 },
      });
      expect(made.status).toBe(201);
      const shown = await api('GET', '/public/plans');
      expect(shown.body.plans.find((p: any) => p.id === made.body.id)).toMatchObject({ pricePaise: 18000, perStudent: true, minStudents: 2 });

      const active = await prisma.student.count({ where: { schoolId: b.schoolId, isActive: true } });
      expect(active).toBeGreaterThan(2);
      const start = () => api('POST', '/billing/orders', { as: otherAdmin, body: { planId: made.body.id } });
      expect((await start()).body.amountPaise).toBe(active * 18000);

      // Two leave before the school pays: the first order must not be reused.
      const kept = await prisma.student.findFirstOrThrow({ where: { schoolId: b.schoolId, isActive: true } });
      await prisma.student.updateMany({ where: { schoolId: b.schoolId, NOT: { id: kept.id } }, data: { isActive: false } });
      const o = await start();
      expect(o.body.amountPaise).toBe(2 * 18000);
      expect((await start()).body.orderId).toBe(o.body.orderId);

      expect(await rzpHook('platform', captured(providers.pay(o.body.orderId)), 'platform-hook')).toBe(200);
      const { body } = await api('GET', '/billing', { as: otherAdmin });
      expect(body).toMatchObject({ status: 'ACTIVE', students: 1, studentsPaidFor: 2, messageAllowance: 10 });

      const byHand = (students: number | null) => api('PUT', `/platform/schools/${b.schoolId}/subscription`, {
        as: root, body: { planId: made.body.id, isTrial: false, paidUntil: '2099-01-01', students },
      });
      expect((await byHand(40)).status).toBe(200);
      expect((await api('GET', '/billing', { as: otherAdmin })).body.messageAllowance).toBe(200);
    });

    it('does not let a school confirm its own subscription payment', async () => {
      const { orderId } = (await api('POST', '/billing/orders', { as: admin, body: { planId } })).body;
      const fake = { id: 'pay_x', order_id: orderId, amount: 299900, currency: 'INR', status: 'captured', method: 'upi' };
      expect(await rzpHook(a.schoolId, captured(fake), webhookSecret)).toBe(200);
      expect(await rzpHook('platform', captured(fake), webhookSecret)).toBe(400);
      expect((await verify(fake)).status).toBe(404);
      expect((await prisma.gatewayOrder.findUniqueOrThrow({ where: { orderId } })).status).toBe('CREATED');
    });
  });

  describe('paid fee reminders', () => {
    let kid: string, kid2: string;
    const send = (studentIds: string[], channels: string[]) =>
      api('POST', '/fee-reminders', { as: admin, body: { studentIds, channels } });
    const phone = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;

    beforeAll(async () => {
      // Children whose parents have a phone number and no login.
      [kid, kid2] = await Promise.all([1, 2].map(async (n) => {
        const s = await prisma.student.create({
          data: { schoolId: a.schoolId, admissionNumber: `K${n}-${a.id}`, firstName: `Kid${n}`, lastName: 'K', dateOfBirth: new Date('2015-01-01'), gender: 'Male' },
        });
        await prisma.parent.create({ data: { firstName: 'P', lastName: 'K', phone: phone(), students: { create: { studentId: s.id } } } });
        await newFee(500, 0, s.id);
        return s.id;
      }));
    });
    beforeEach(async () => {
      providers.sent = [];
      providers.msg91 = { status: 200, body: { type: 'success', message: 'req-1' } };
      await prisma.feeReminder.deleteMany({ where: { studentId: { in: [kid, kid2] } } });
      await prisma.outboundMessage.deleteMany({ where: { schoolId: a.schoolId } });
    });

    it('reaches parents who have only a phone, and follows delivery reports', async () => {
      expect((await send([kid], [])).body).toMatchObject({ sent: 0, unreachable: 1 });
      expect((await send([kid], ['WHATSAPP', 'SMS'])).body).toMatchObject({ sent: 1, messages: { accepted: 2, failed: 0 } });
      const [wa, sms] = providers.sent;
      expect(wa.authkey).toBe('msg-key');
      const [to] = wa.body.payload.template.to_and_components;
      expect(to.to[0]).toMatch(/^919\d{9}$/);
      expect(to.components.body_2.value).toBe('500');
      expect(sms.body.recipients[0]).toMatchObject({ mobiles: to.to[0], student: 'Kid1 K', amount: '500' });

      const report = (body: unknown, token = 'msg-token') => webhook('/msg91', body, { 'X-Webhook-Token': token });
      expect(await report({ crqid: to.CRQID, eventName: 'read' }, 'nope')).toBe(401);
      expect(await report({ crqid: to.CRQID, eventName: 'read' })).toBe(200);
      expect(await report({ crqid: to.CRQID, eventName: 'delivered' })).toBe(200);
      expect(await report([{ requestId: 'req-1', telNum: to.to[0], status: '2', failureReason: 'DND' }])).toBe(200);
      expect(await report('nonsense')).toBe(200);
      const { recent, used } = (await api('GET', '/fee-reminders/messages', { as: admin })).body;
      const by = Object.fromEntries(recent.map((m: any) => [m.channel, m]));
      expect(by.WHATSAPP.status).toBe('READ');
      expect(by.SMS).toMatchObject({ status: 'FAILED', error: 'DND' });
      expect(used).toBe(1);
      // Within a day, not again.
      expect((await send([kid], ['SMS'])).body).toMatchObject({ sent: 0, recentlyReminded: 1 });
    });

    it('stays inside the allowance, also when two people send at once', async () => {
      await prisma.outboundMessage.create({ data: { schoolId: a.schoolId, channel: 'SMS', phone: '91', status: 'SENT' } });
      // 3 included, 1 used, 2 needed by each of two senders.
      const both = await Promise.all([send([kid], ['WHATSAPP', 'SMS']), send([kid2], ['WHATSAPP', 'SMS'])]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(providers.sent).toHaveLength(2);
      expect(await prisma.feeReminder.count({ where: { studentId: { in: [kid, kid2] } } })).toBe(1);
    });

    it('can be tried again after a refusal, but not when the outcome is unknown', async () => {
      providers.msg91 = { status: 200, body: { type: 'error', message: 'Invalid template' } };
      expect((await send([kid], ['SMS'])).body).toMatchObject({ sent: 0, messages: { failed: 1, error: 'Invalid template' } });
      providers.msg91 = 'silent';
      expect((await send([kid], ['SMS'])).body).toMatchObject({ sent: 1, messages: { accepted: 1, failed: 0 } });
      expect((await send([kid], ['SMS'])).body).toMatchObject({ sent: 0, recentlyReminded: 1 });
    });

    it('includes no paid messages once the plan has run out', async () => {
      await prisma.schoolSubscription.update({ where: { schoolId: a.schoolId }, data: { paidUntil: new Date(Date.now() - 3 * DAY) } });
      expect((await send([kid], ['SMS'])).status).toBe(409);
      expect(providers.sent).toHaveLength(0);
    });
  });
});
