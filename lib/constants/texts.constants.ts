// Every sentence a user reads, in Turkish, in one place (data contract §3.1); the sentences are
// Stok Takip Programı 1.0's. A program passes `texts` to replace any of them; `{name}` marks a
// value filled in.

const STOCK_TEXTS = {
  warehouses: {
    codeRequired: "Depo kodunu yazın.",
    nameRequired: "Deponun adını yazın.",
    codeTaken: "Bu depo kodu kullanılıyor. Başka bir kod yazın.",
    notFound:
      "Depo bulunamadı; silinmiş olabilir. Listeyi yenileyip yeniden seçin.",
    virtualLocked: "Sistem depoları değiştirilemez.",
    inUse: "Hareketi, belgesi ya da sayımı olan depo silinemez; pasif yapın.",
  },
  locations: {
    codeRequired: "Raf kodunu yazın.",
    codeTaken: "Bu raf kodu bu depoda var. Başka bir kod yazın.",
    notFound:
      "Raf bulunamadı; silinmiş olabilir. Listeyi yenileyip yeniden seçin.",
    notInWarehouse: "Raf bu depoda bulunamadı.",
    parentMissing: "Üst raf bu depoda bulunamadı.",
    parentCycle: "Bir raf kendi alt rafının altına taşınamaz.",
    virtualWarehouse: "Sanal depolarda raf olmaz.",
    inUse: "Hareketi ya da belgesi olan raf silinemez; pasif yapın.",
    rangePrefix: "Raf kodlarının önekini yazın.",
    rangeNumbers: "Raf numaraları 1 ile 999 arasında olmalı.",
    rangeLevels: "Kat sayısı 0 ile 20 arasında olmalı.",
  },
  moves: {
    virtualWarehouse: "Sanal depolarda raf değiştirilemez.",
    productMissing:
      "Ürün bulunamadı; silinmiş olabilir. Listeyi yenileyip yeniden seçin.",
    service: "Hizmet kartının stoğu olmaz.",
    labor: "İşçilik kartının stoğu olmaz.",
    sameLocation: "Hedef raf, ürünün durduğu raftan farklı olmalı.",
    passive: "{code} rafı pasif; önce rafı etkinleştirin.",
    serialRequired: "Taşınacak seri numarasını girin.",
    serialOne: "Seri numaralı üründe her seferinde bir adet taşınır.",
    serialNotHere: "{serial} seri numarası bu rafta değil.",
    lotMissing: "{lot} lotu bulunamadı.",
    quantity: "Taşınacak miktar sıfırdan büyük olmalı.",
    shelfShort:
      "{name}: rafta yeterli stok yok. Taşınacak miktarı azaltın ya da ürünün durduğu rafı okutun.",
    shelfShortField:
      "Rafta yeterli stok yok. Taşınacak miktarı azaltın ya da ürünün durduğu rafı okutun.",
    locationShort:
      "{name}: {location} stoğunda yeterli miktar yok. Taşınacak miktarı azaltın ya da ürünün durduğu rafı okutun.",
    locationShortField: "Rafta yeterli stok yok.",
    noLocation: "rafsız",
  },
  ledger: {
    reversalNote: "İptal",
    serialRequired: "Seri izlenen üründe seri numarası zorunludur.",
    lotRequired: "Lot izlenen üründe lot numarası zorunludur.",
    untracked:
      "{name} kartında stok tutulmuyor; hareket yazılmaz. Stok tutulacaksa kartta stok takibini açın.",
    negativeTracked:
      "Lot ya da seri izlenen üründe stok eksiye düşemez: {list}.",
    negativeWarn: "Stok eksiye düşecek: {list}. Yine de yazmak için onaylayın.",
    negativeForbid: "Depoda yeterli stok yok: {list}.",
    reverseTracked:
      "İptal edilemez; lot ya da seri izlenen üründe stok eksiye düşer: {list}. Önce bu ürünlerin sonraki çıkışlarını iptal edin ya da yeniden giriş yapın.",
    reverseWarn:
      "İptal stoğu eksiye düşürür: {list}. Yine de iptal etmek için onaylayın.",
    reverseForbid:
      "İptal stoğu eksiye düşürür: {list}. Önce stoğu yerine getirin.",
    reverseSerial:
      "İptal edilemez; seri numarası belgenin bıraktığı yerde değil ya da başka yerde stokta: {list}. Önce bu seri numarasını sonradan hareket ettiren belgeleri iptal edin.",
    superseded:
      "{name} için bundan sonra yeni bir kayıt var; geri alınırsa stok yanlış olur. Önce sonraki kaydı geri alın.",
    wholeQuantity: "{name} tam sayıyla sayılır; miktarı küsuratsız yazın.",
    shortage: "{name} ({place}: {quantity} eksik)",
    shortageLocation: "{code} rafı",
    shortageLot: "{lot} lotu",
    more: " ve {count} kalem daha",
  },
  lots: {
    lotNoRequired: "Lot numarasını yazın.",
    notFound:
      "Lot bulunamadı; silinmiş olabilir. Listeyi yenileyip yeniden seçin.",
    statusPending: "onay bekliyor",
    statusBlocked: "bloke",
    statusQuarantine: "karantinada",
    statusRecalled: "geri çağrıldı",
    statusDestroyed: "imha edildi",
  },
  serials: {
    serialNoRequired: "Seri numarasını yazın.",
    oneUnit: "{name}: seri numaralı üründe her satır bir adettir.",
    notFound:
      "Seri numarası bulunamadı; silinmiş olabilir. Listeyi yenileyip yeniden seçin.",
    inStock: "{serial} seri numarası zaten stokta.",
    notHere: "{serial} seri numarası bu depoda stokta değil.",
    alreadySold: "{serial} seri numarası daha önce satılmış ya da çıkmış.",
    elsewhere: "{serial} seri numarası zaten stokta: {product}.",
    imeiDigits:
      "{value} geçerli bir IMEI değil: IMEI yalnızca rakamdan oluşur. Kutudaki ya da cihazdaki (*#06#) IMEI’yi okutun.",
    imeiLength:
      "{value} geçerli bir IMEI değil: {length} hane, IMEI 15 hanedir. Kutudaki ya da cihazdaki (*#06#) IMEI’yi okutun.",
    imeiCheck:
      "{value} geçerli bir IMEI değil: son hane (kontrol hanesi) tutmuyor; bir hane yanlış okunmuş ya da yazılmış olabilir. Numarayı yeniden okutun.",
  },
  reasons: {
    nameRequired: "Nedenin adını yazın.",
    nameTaken: "Bu kapsamda aynı adla bir neden var.",
    notFound:
      "Neden bulunamadı; silinmiş olabilir. Listeyi yenileyip yeniden seçin.",
  },
  policies: {
    locationElsewhere: "Varsayılan raf bu depoda bulunamadı.",
    minAboveMax: "En az miktar en çok miktardan büyük olamaz.",
  },
  products: {
    baseUnitMoved:
      "Hareketi olan ürünün ana birimi değiştirilemez; yeni ürün açın.",
    trackingMoved: "Hareketi olan ürünün izleme türü değiştirilemez.",
    formatInStock:
      "Stokta bu biçime uymayan seri numarası var ({serial}): {problem} Önce o seriyi çıkarın ya da biçimi değiştirmeyin.",
    imeiInStock:
      "Stokta IMEI olmayan seri numarası var ({serial}). Önce o seriyi çıkarın ya da IMEI denetimini açmayın.",
    removeMoved: "Hareketi var; pasif yapın.",
    removeVariantMoved:
      "{sku} seçeneğinin hareketi var; silmek yerine pasif yapın.",
    removeUnitMoved: "Hareketlerde kullanılan bir birim kaldırılamaz.",
  },
  goods: {
    quantity: "Gelen miktar sıfırdan büyük olmalı.",
    serialCount: "Seri takibinde her adet için bir seri no yazın.",
    serialRepeated: "{serial} seri numarası bu girişte iki kez yazılmış.",
    lotRequired: "Lot takibinde lot numarasını yazın.",
    expiryRequired: "{lot} lotunun son kullanma tarihini yazın.",
    expiryDiffers:
      "{lot} lotunun son kullanma tarihi {date} olarak kayıtlı. Tarihi düzeltin ya da başka bir lot numarası yazın.",
  },
  // `{Item}`, `{item}`, `{ItemGen}`, `{itemGen}`: the card in the program's word (`StockTerm`).
  items: {
    notFound:
      "{Item} bulunamadı; silinmiş olabilir. Listeyi yenileyip yeniden seçin.",
    notStocked:
      "Bu kayıtta stok tutulmuyor; hizmet ve işçilikte de stok olmaz.",
    tracked: "Seri ya da lot izlenen {item} stoğa mal kabulle girer.",
    supplierMissing:
      "Tedarikçi bulunamadı; silinmiş olabilir. Listeyi yenileyip yeniden seçin.",
  },
  labels: {
    itemTitle: "{Item} etiketi",
    shelfTitle: "Raf etiketi",
    shelfMissing:
      "{ItemGen} raf yeri yok; önce Stok ayarları'ndan raf yerini yazın.",
    code: "Kod etikete basılamıyor: yalnız Latin harf, rakam ve işaret olabilir.",
    narrow:
      "Kod bu ölçüye okunur biçimde sığmıyor; daha geniş bir etiket seçin ya da kodu kısaltın.",
    count: "Etiket sayısı 1 ile 500 arasında olmalı.",
    size: "Bu etiket ölçüsü yok; listeden bir ölçü seçin.",
    shelfItems: "{count} {item}",
    shelfWhere: "{block} bloğu · {shelf}. raf · {bin}. göz",
  },
} as const;

/** The module's sentences. */
type StockTexts = {
  readonly [Group in keyof typeof STOCK_TEXTS]: {
    readonly [Key in keyof (typeof STOCK_TEXTS)[Group]]: string;
  };
};

/** Any of the sentences replaced, group by group. */
type StockTextOverrides = {
  readonly [Group in keyof StockTexts]?: Partial<StockTexts[Group]>;
};

export { STOCK_TEXTS };
export type { StockTextOverrides, StockTexts };
