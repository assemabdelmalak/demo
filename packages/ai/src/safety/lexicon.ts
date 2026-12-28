import { type AllergenCode } from '@radd/shared';

/**
 * Words that name an allergen on a menu, in English, Arabic and French (AI_ARCHITECTURE §B6.1), as
 * `normalizeSearchText` writes them: no accents, no tashkeel, ة as ه, أ إ آ as ا. They are used to
 * notice a mention, never to say what a dish contains. Phase 7 adds the Arabizi spellings.
 *
 * فستق alone usually means pistachio in Lebanon but can mean peanut, so it is in both lists.
 */
export const ALLERGEN_WORDS: Readonly<Record<AllergenCode, readonly string[]>> = {
  gluten: [
    ...['gluten', 'wheat', 'flour', 'bread', 'bulgur', 'burghul', 'freekeh', 'barley', 'semolina'],
    ...['غلوتين', 'جلوتين', 'قمح', 'طحين', 'خبز', 'برغل', 'فريكه', 'شعير', 'سميد'],
    ...['ble', 'farine', 'pain', 'boulgour', 'orge', 'semoule'],
  ],
  crustaceans: [
    ...['crustacean', 'shellfish', 'shrimp', 'prawn', 'crab', 'lobster'],
    ...['قشريات', 'قريدس', 'جمبري', 'روبيان', 'سلطعون', 'كركند'],
    ...['crustace', 'crevette', 'crabe', 'homard'],
  ],
  eggs: ['egg', 'mayonnaise', 'بيض', 'مايونيز', 'oeuf', 'œuf'],
  fish: ['fish', 'salmon', 'tuna', 'anchovy', 'سمك', 'سلمون', 'تونا', 'poisson', 'saumon', 'thon'],
  peanuts: ['peanut', 'groundnut', 'فول سوداني', 'فستق عبيد', 'فستق', 'cacahuete', 'arachide'],
  soybeans: ['soy', 'soya', 'soybean', 'tofu', 'صويا', 'توفو', 'soja'],
  milk: [
    ...['milk', 'dairy', 'lactose', 'cheese', 'labneh', 'yogurt', 'yoghurt', 'butter', 'ghee'],
    ...['cream', 'whey', 'casein'],
    ...['حليب', 'البان', 'لاكتوز', 'جبن', 'جبنه', 'لبنه', 'لبن', 'زبده', 'سمنه', 'قشطه', 'كريما'],
    ...['lait', 'laitier', 'fromage', 'beurre', 'creme', 'yaourt'],
  ],
  tree_nuts: [
    ...['nut', 'walnut', 'almond', 'cashew', 'hazelnut', 'pistachio', 'pecan', 'pine nut'],
    ...['مكسرات', 'جوز', 'لوز', 'كاجو', 'بندق', 'فستق', 'فستق حلبي', 'صنوبر'],
    ...['noix', 'fruits a coque', 'amande', 'noisette', 'pistache', 'pignon'],
  ],
  celery: ['celery', 'celeriac', 'كرفس', 'celeri'],
  mustard: ['mustard', 'خردل', 'moutarde'],
  sesame: ['sesame', 'tahini', 'tahina', 'tahineh', 'سمسم', 'طحينه'],
  sulphites: ['sulphite', 'sulfite', 'كبريتيت'],
  lupin: ['lupin', 'lupine', 'ترمس'],
  molluscs: [
    ...['mollusc', 'mollusk', 'squid', 'octopus', 'mussel', 'oyster', 'clam', 'calamari'],
    ...['رخويات', 'حبار', 'اخطبوط', 'بلح البحر', 'محار', 'كالاماري'],
    ...['mollusque', 'calamar', 'poulpe', 'moule', 'huitre'],
  ],
};

/** Allergies in general, without naming one. */
export const ALLERGY_WORDS: readonly string[] = [
  ...[
    'allergy',
    'allergies',
    'allergic',
    'allergen',
    'hypoallergenic',
    'intolerance',
    'intolerant',
  ],
  ...['celiac', 'coeliac'],
  ...['حساسيه', 'حساسيات', 'تحسس', 'سيلياك', 'مسببات الحساسيه'],
  ...['allergie', 'allergique', 'allergene', 'intolerant', 'coeliaque', 'cœliaque'],
];
