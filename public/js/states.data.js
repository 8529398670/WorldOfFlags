// The 50 US states — powers the "US States" (identify the flag) and
// "US State Capitals" modes. Each entry: [code, name, slug, capital].
// The flag PNG lives at /state-flags/<slug>-large.png (the large variant).
// Sourced from us-states/data/states.csv.

const RAW = [
  ['AL', 'Alabama', 'alabama', 'Montgomery'],
  ['AK', 'Alaska', 'alaska', 'Juneau'],
  ['AZ', 'Arizona', 'arizona', 'Phoenix'],
  ['AR', 'Arkansas', 'arkansas', 'Little Rock'],
  ['CA', 'California', 'california', 'Sacramento'],
  ['CO', 'Colorado', 'colorado', 'Denver'],
  ['CT', 'Connecticut', 'connecticut', 'Hartford'],
  ['DE', 'Delaware', 'delaware', 'Dover'],
  ['FL', 'Florida', 'florida', 'Tallahassee'],
  ['GA', 'Georgia', 'georgia', 'Atlanta'],
  ['HI', 'Hawaii', 'hawaii', 'Honolulu'],
  ['ID', 'Idaho', 'idaho', 'Boise'],
  ['IL', 'Illinois', 'illinois', 'Springfield'],
  ['IN', 'Indiana', 'indiana', 'Indianapolis'],
  ['IA', 'Iowa', 'iowa', 'Des Moines'],
  ['KS', 'Kansas', 'kansas', 'Topeka'],
  ['KY', 'Kentucky', 'kentucky', 'Frankfort'],
  ['LA', 'Louisiana', 'louisiana', 'Baton Rouge'],
  ['ME', 'Maine', 'maine', 'Augusta'],
  ['MD', 'Maryland', 'maryland', 'Annapolis'],
  ['MA', 'Massachusetts', 'massachusetts', 'Boston'],
  ['MI', 'Michigan', 'michigan', 'Lansing'],
  ['MN', 'Minnesota', 'minnesota', 'Saint Paul'],
  ['MS', 'Mississippi', 'mississippi', 'Jackson'],
  ['MO', 'Missouri', 'missouri', 'Jefferson City'],
  ['MT', 'Montana', 'montana', 'Helena'],
  ['NE', 'Nebraska', 'nebraska', 'Lincoln'],
  ['NV', 'Nevada', 'nevada', 'Carson City'],
  ['NH', 'New Hampshire', 'new-hampshire', 'Concord'],
  ['NJ', 'New Jersey', 'new-jersey', 'Trenton'],
  ['NM', 'New Mexico', 'new-mexico', 'Santa Fe'],
  ['NY', 'New York', 'new-york', 'Albany'],
  ['NC', 'North Carolina', 'north-carolina', 'Raleigh'],
  ['ND', 'North Dakota', 'north-dakota', 'Bismarck'],
  ['OH', 'Ohio', 'ohio', 'Columbus'],
  ['OK', 'Oklahoma', 'oklahoma', 'Oklahoma City'],
  ['OR', 'Oregon', 'oregon', 'Salem'],
  ['PA', 'Pennsylvania', 'pennsylvania', 'Harrisburg'],
  ['RI', 'Rhode Island', 'rhode-island', 'Providence'],
  ['SC', 'South Carolina', 'south-carolina', 'Columbia'],
  ['SD', 'South Dakota', 'south-dakota', 'Pierre'],
  ['TN', 'Tennessee', 'tennessee', 'Nashville'],
  ['TX', 'Texas', 'texas', 'Austin'],
  ['UT', 'Utah', 'utah', 'Salt Lake City'],
  ['VT', 'Vermont', 'vermont', 'Montpelier'],
  ['VA', 'Virginia', 'virginia', 'Richmond'],
  ['WA', 'Washington', 'washington', 'Olympia'],
  ['WV', 'West Virginia', 'west-virginia', 'Charleston'],
  ['WI', 'Wisconsin', 'wisconsin', 'Madison'],
  ['WY', 'Wyoming', 'wyoming', 'Cheyenne'],
];

// Bump to bust browser caches (flags are served with a long max-age).
export const STATE_FLAG_VERSION = 1;

export const US_STATES = RAW.map(([code, name, slug, capital]) => ({
  code,
  name,
  slug,
  capital,
  // No `region` — the whole set is one pool, so distractors are any US state.
  flag: `/state-flags/${slug}-large.png?v=${STATE_FLAG_VERSION}`,
}));

export const US_BY_CODE = Object.fromEntries(US_STATES.map((s) => [s.code, s]));
