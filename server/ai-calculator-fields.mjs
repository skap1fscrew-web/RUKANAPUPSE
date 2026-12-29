export const limits={price:1e8,targetMargin:99.99,targetRoi:100000,cost:1e8,logistics:1e8,spp:100,drr:100,commission:100,acquiring:100,tax:100,packaging:1e8,brand:100,stars:100};
export const canCalculate=scopes=>['calculator','profit','costs','ads'].every(s=>scopes.includes(s));
