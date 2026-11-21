import { afterEach, describe, expect, it, vi } from "vitest";
import { MarzPayError, marzCollect, sanitizeMarzCallbackUrl } from "./marzpay.server";

describe("MarzPay server integration", () => {
  const prevKey = process.env["MARZPAY_API_KEY"];
  const prevSecret = process.env["MARZPAY_API_SECRET"];

  afterEach(() => {
    vi.unstubAllGlobals();
    if (prevKey === undefined) delete process.env["MARZPAY_API_KEY"];
    else process.env["MARZPAY_API_KEY"] = prevKey;
    if (prevSecret === undefined) delete process.env["MARZPAY_API_SECRET"];
    else process.env["MARZPAY_API_SECRET"] = prevSecret;
  });

  it("sanitizes callback_url to allow public HTTPS URLs and omit local/http/oversized URLs", () => {
    expect(sanitizeMarzCallbackUrl("https://moviestream.vercel.app/api/public/marzpay/webhook")).toBe(
      "https://moviestream.vercel.app/api/public/marzpay/webhook",
    );
    expect(sanitizeMarzCallbackUrl("http://localhost:3000/api/public/marzpay/webhook")).toBeUndefined();
    expect(sanitizeMarzCallbackUrl("https://localhost/api/public/marzpay/webhook")).toBeUndefined();
    expect(sanitizeMarzCallbackUrl("https://192.168.1.10/api/public/marzpay/webhook")).toBeUndefined();
    expect(sanitizeMarzCallbackUrl("http://moviestream.vercel.app/api/public/marzpay/webhook")).toBeUndefined();
    expect(sanitizeMarzCallbackUrl(`https://moviestream.vercel.app/${"a".repeat(250)}`)).toBeUndefined();
  });

  it("retries without callback_url when MarzPay rejects a Vercel callback link with validation error", async () => {
    process.env["MARZPAY_API_KEY"] = "test-key";
    process.env["MARZPAY_API_SECRET"] = "test-secret";

    const sentPayloads: Record<string, unknown>[] = [];
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      sentPayloads.push(body);
      if ("callback_url" in body) {
        return new Response(
          JSON.stringify({
            status: "error",
            message: "Please check your input and try again.",
            errors: { callback_url: ["The callback url is not allowed."] },
          }),
          { status: 422, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          status: "success",
          data: {
            transaction: {
              uuid: "11111111-2222-4333-8444-555555555555",
              status: "processing",
              provider_reference: "MZ-REF-1",
            },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await marzCollect({
      amount: 3000,
      phone: "+256772123456",
      reference: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      description: "MovieStream Weekly plan",
      callbackUrl: "https://moviestream-abc.vercel.app/api/public/marzpay/webhook",
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentPayloads[0]).toHaveProperty(
      "callback_url",
      "https://moviestream-abc.vercel.app/api/public/marzpay/webhook",
    );
    expect(sentPayloads[1]).not.toHaveProperty("callback_url");
    expect(res.uuid).toBe("11111111-2222-4333-8444-555555555555");
    expect(res.providerReference).toBe("MZ-REF-1");
  });

  it("omits localhost callback_url automatically without failing", async () => {
    process.env["MARZPAY_API_KEY"] = "test-key";
    process.env["MARZPAY_API_SECRET"] = "test-secret";

    const sentPayloads: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        sentPayloads.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return new Response(
          JSON.stringify({
            status: "success",
            data: { transaction: { uuid: "22222222-2222-4333-8444-555555555555", status: "pending" } },
          }),
          { status: 200 },
        );
      }),
    );

    const res = await marzCollect({
      amount: 12000,
      phone: "+256701123456",
      reference: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      description: "MovieStream Monthly plan",
      callbackUrl: "http://localhost:3000/api/public/marzpay/webhook",
    });

    expect(sentPayloads).toHaveLength(1);
    expect(sentPayloads[0]).not.toHaveProperty("callback_url");
    expect(res.uuid).toBe("22222222-2222-4333-8444-555555555555");
  });

  it("surfaces field-level MarzPay validation errors cleanly without retrying phone errors", async () => {
    process.env["MARZPAY_API_KEY"] = "test-key";
    process.env["MARZPAY_API_SECRET"] = "test-secret";

    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          status: "error",
          message: "Please check your input and try again.",
          errors: { phone_number: ["The phone number is not registered for mobile money."] },
        }),
        { status: 422 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      marzCollect({
        amount: 3000,
        phone: "+256772123456",
        reference: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        description: "MovieStream Weekly plan",
        callbackUrl: "https://moviestream.vercel.app/api/public/marzpay/webhook",
      }),
    ).rejects.toThrow(/phone number: The phone number is not registered for mobile money/);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    try {
      await marzCollect({
        amount: 3000,
        phone: "+256772123456",
        reference: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        description: "MovieStream Weekly plan",
      });
    } catch (e) {
      expect(e).toBeInstanceOf(MarzPayError);
      expect((e as MarzPayError).status).toBe(422);
    }
  });

  it("retries without callback_url on generic VALIDATION_ERROR without field details", async () => {
    process.env["MARZPAY_API_KEY"] = '"quoted-key"';
    process.env["MARZPAY_API_SECRET"] = '"quoted-secret"';

    const sentHeaders: string[] = [];
    const sentPayloads: Record<string, unknown>[] = [];
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      sentHeaders.push(headers["Authorization"] ?? "");
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      sentPayloads.push(body);
      if ("callback_url" in body) {
        return new Response(
          JSON.stringify({
            status: "error",
            message: "Please check your input and try again.",
            error_code: "VALIDATION_ERROR",
          }),
          { status: 422, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          status: "success",
          data: { transaction: { uuid: "33333333-3333-4333-8333-333333333333", status: "pending" } },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await marzCollect({
      amount: 3000,
      phone: "+256772123456",
      reference: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      description: "MovieStream Weekly plan",
      callbackUrl: "https://moviestream-preview.vercel.app/api/public/marzpay/webhook",
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentHeaders[0]).toBe(`Basic ${Buffer.from("quoted-key:quoted-secret").toString("base64")}`);
    expect(sentPayloads[1]).not.toHaveProperty("callback_url");
    expect(res.uuid).toBe("33333333-3333-4333-8333-333333333333");
  });
});
