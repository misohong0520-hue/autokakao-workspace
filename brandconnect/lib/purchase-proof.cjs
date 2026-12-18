/** 상품 페이지의 공개 구조화 데이터만 읽는다. 페이지 JavaScript는 실행하지 않는다. */
function amount(value) {
  if (!["number", "string"].includes(typeof value)) return null;
  if (typeof value === "string" && !/^\d+(?:\.0+)?$/.test(value)) return null;
  const n = Number(value);
  return value != null && Number.isSafeInteger(n) && n >= 0 && n <= 2147483647
    ? n
    : null;
}
function validGtin(value) {
  if (
    typeof value !== "string" ||
    !/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(value)
  )
    return false;
  const digits = [...value].map(Number),
    check = digits.pop();
  const sum = digits
    .reverse()
    .reduce((sum, n, i) => sum + n * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}
function nodes(value) {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== "object") return [];
  return [value, ...nodes(value["@graph"])];
}
function proofFromHtml(html, raw) {
  const stateProof = proofFromState(
    assignedJson(html, "__PRELOADED_STATE__"),
    raw,
  );
  if (stateProof) return stateProof;
  const blocks = [
    ...html.matchAll(
      /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
    ),
  ];
  const products = blocks
    .flatMap((m) => {
      try {
        return nodes(JSON.parse(m[1]));
      } catch {
        return [];
      }
    })
    .filter((n) => n["@type"] === "Product");
  for (const item of products) {
    const gtin =
      item.gtin13 ?? item.gtin14 ?? item.gtin12 ?? item.gtin8 ?? item.gtin;
    const offer = Array.isArray(item.offers)
      ? item.offers.length === 1
        ? item.offers[0]
        : null
      : item.offers;
    // 구매 조건 누락을 무료배송·단일 옵션·일반 할인으로 추정하지 않는다.
    if (
      !validGtin(gtin) ||
      !item.sku ||
      item.hasVariant ||
      !offer ||
      offer["@type"] !== "Offer" ||
      offer.priceCurrency !== "KRW"
    )
      continue;
    if (
      offer.validForMemberTier ||
      offer.priceSpecification?.validForMemberTier ||
      !String(offer.availability).endsWith("/InStock")
    )
      continue;
    const shipping = Array.isArray(offer.shippingDetails)
      ? offer.shippingDetails.length === 1
        ? offer.shippingDetails[0]
        : null
      : offer.shippingDetails;
    if (
      !shipping ||
      shipping.shippingRate?.currency !== "KRW" ||
      shipping.shippingDestination?.addressCountry !== "KR" ||
      shipping.shippingDestination?.addressRegion
    )
      continue;
    const price = amount(offer.price),
      fee = amount(shipping.shippingRate.value);
    if (
      !price ||
      fee === null ||
      price !== (raw.discountedSalePrice ?? raw.salePrice)
    )
      continue;
    const quantity = amount(item.numberOfItems);
    if (
      !quantity ||
      !raw.enabled ||
      raw.productStatus !== "SALE" ||
      raw.storeStatus !== "ACTIVE" ||
      raw.affiliateStorePenalty
    )
      continue;
    return {
      canonicalKey: `gtin:${gtin}`,
      offerKey: `gtin:${gtin}:qty:${quantity}:KR-general`,
      price,
      shipping: fee,
      available: true,
      affiliateEligible: true,
      optionVerified: true,
      publicDiscount: true,
      source: raw.productUrl,
      description: `공개 Product/Offer 구조화 데이터 · SKU ${String(item.sku).slice(0, 100)} · ${quantity}개 구성 · 대한민국 일반 배송`,
    };
  }
  return null;
}
function proofFromState(state, raw, now = Date.now()) {
  const p = state?.product;
  if (
    !p ||
    p.optionUsable !== false ||
    p.productStatusType !== "SALE" ||
    p.statusType !== "SALE" ||
    p.soldout !== false ||
    !(amount(p.stockQuantity) > 0)
  )
    return null;
  if (
    p.channelProductDisplayStatusType !== "ON" ||
    p.storeKeepExclusiveProduct !== false ||
    p.isPayMember !== false
  )
    return null;
  if (
    !raw.enabled ||
    raw.productStatus !== "SALE" ||
    raw.storeStatus !== "ACTIVE" ||
    raw.affiliateStorePenalty
  )
    return null;
  let expected;
  try {
    expected = new URL(raw.productUrl).pathname.match(/\/products\/(\d+)/)?.[1];
  } catch {
    return null;
  }
  if (String(p.id) !== expected) return null;
  const catalog = p.epInfo?.matchingModelId;
  if (!Number.isSafeInteger(catalog) || catalog <= 0) return null;
  const options = p.standardGroupProduct?.purchaseOptions;
  if (
    !Array.isArray(options) ||
    !options.length ||
    options.some(
      (v) => !v.standardPurchaseOptionName || !v.purchaseOptionValueName,
    )
  )
    return null;
  const price = amount(p.benefitsView?.discountedSalePrice),
    fee = amount(p.productDeliveryInfo?.baseFee);
  if (
    !price ||
    fee === null ||
    price !== (raw.discountedSalePrice ?? raw.salePrice) ||
    amount(p.salePrice) !== raw.salePrice
  )
    return null;
  const delivery = p.productDeliveryInfo;
  if (
    !["FREE", "PAID"].includes(delivery.deliveryFeeType) ||
    delivery.installationFee ||
    !delivery.deliveryMethodTypes?.includes("DELIVERY")
  )
    return null;
  if (delivery.deliveryFeeType === "FREE" && fee !== 0) return null;
  const policies = p.benefitsPolicy?.specialDiscountPolicies;
  if (
    policies != null &&
    (!Array.isArray(policies) ||
      policies.some(
        (v) =>
          v.specialDiscountType !== "PROMOTION" ||
          !Number.isFinite(Date.parse(v.startDate)) ||
          !Number.isFinite(Date.parse(v.endDate)) ||
          Date.parse(v.startDate) > now ||
          Date.parse(v.endDate) < now,
      ))
  )
    return null;
  const values = options
    .map((v) => [
      String(v.standardPurchaseOptionName).normalize("NFC"),
      String(v.purchaseOptionValueName).normalize("NFC"),
    ])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return {
    canonicalKey: `naver-catalog:${catalog}`,
    offerKey: `naver-catalog:${catalog}:${JSON.stringify(values)}:KR-mainland`,
    price,
    shipping: fee,
    available: true,
    affiliateEligible: true,
    optionVerified: true,
    publicDiscount: true,
    source: raw.productDescriptionUrl,
    description: `${values.map((v) => v.join(" ")).join(" · ")} · 대한민국 일반 배송 지역${delivery.deliveryFeePolicyText ? " · " + String(delivery.deliveryFeePolicyText).slice(0, 180) : ""}`,
  };
}
/** JSON 구문만 파싱한다. 할당문 뒤의 웹사이트 코드를 eval하지 않는다. */
function assignedJson(html, name) {
  const marker = new RegExp("(?:window\\.)?" + name + "\\s*=\\s*").exec(html);
  if (!marker) return null;
  const start = marker.index + marker[0].length;
  if (!["{", "["].includes(html[start])) return null;
  let depth = 0,
    quoted = false,
    escaped = false;
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') quoted = false;
      continue;
    }
    if (c === '"') {
      quoted = true;
      continue;
    }
    if (c === "{" || c === "[") depth++;
    if (c === "}" || c === "]") depth--;
    if (depth === 0) {
      const input = html.slice(start, i + 1);
      let safe = "",
        inside = false,
        escape = false;
      for (let p = 0; p < input.length; p++) {
        const token = input[p];
        if (inside) {
          safe += token;
          if (escape) escape = false;
          else if (token === "\\") escape = true;
          else if (token === '"') inside = false;
          continue;
        }
        if (token === '"') {
          inside = true;
          safe += token;
          continue;
        }
        const absent = /^(?:undefined|NaN|-?Infinity)(?=\s*[,}\]])/.exec(
          input.slice(p),
        );
        if (absent && /[:,\[]\s*$/.test(safe)) {
          safe += "null";
          p += absent[0].length - 1;
        } else safe += token;
      }
      try {
        return JSON.parse(safe);
      } catch {
        return null;
      }
    }
  }
  return null;
}
module.exports = { proofFromHtml, proofFromState, validGtin, assignedJson };
