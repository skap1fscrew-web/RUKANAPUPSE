import test from 'node:test';
import assert from 'node:assert/strict';
import {productLinks,yandexCardUrl} from '../product-links.mjs';

test('ЯМ — только витрина покупателя для нужного артикула и домена',async()=>{
  const url='https://market.yandex.ru/card/slug/123';
  const row=(offerId,showcaseUrl)=>({offer:{offerId},showcaseUrls:[{showcaseType:'B2B',showcaseUrl:'https://market.yandex.ru/business'},{showcaseType:'B2C',showcaseUrl}]});
  const result=await yandexCardUrl({businessId:1,apiKey:'test'},'05532',['05532_S','055320'],async(_,opts)=>{
    assert.deepEqual(JSON.parse(opts.body).offerIds,['05532','05532_S']);
    return Response.json({result:{offerMappings:[row('055320',url+'4'),row('05532','https://market.yandex.ru.invalid'),row('05532_S',url)]}});
  });
  assert.equal(result,url);
});
test('Мелори — нет запроса ЯМ, ссылка Ozon по SKU, отсутствующий товар без ссылки',async()=>{
  for (const sku of [null,'456']) {
    const pool={query:async(sql,params)=>{
      assert.deepEqual(params,['melori','06285']);
      assert.match(sql,/account_id/);
      return {rows:sku?[{sku}]:[]};
    }};
    assert.deepEqual(await productLinks(pool,'melori','06285'),{ozon:sku?'https://www.ozon.ru/product/456/':null});
  }
});
