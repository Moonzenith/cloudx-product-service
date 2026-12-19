export interface Product {
  description: string;
  id: string;
  price: number;
  title: string;
  image?: string;
}

export const products: Product[] = [
  {
    description:
      'A party game for horrible people. Fill in the blanks with the most offensive card in your hand.',
    id: '7567ec4b-b10c-48c5-9345-fc73c48a80aa',
    price: 29,
    title: 'Cards Against Humanity',
    image:
      'https://cf.geekdo-images.com/nYLrPiI9gnvlrwOrKQ4_CA__previewthumb/img/8aCaiLLYOQxin1lC-deTJ2PTrdQ=/fit-in/300x320/filters:strip_icc()/pic2909692.jpg',
  },
  {
    description:
      'The 30-card comic strip game. Build the punchline, then watch your friendships fall apart.',
    id: '7567ec4b-b10c-48c5-9345-fc73c48a80a1',
    price: 25,
    title: 'Joking Hazard',
    image:
      'https://cf.geekdo-images.com/ohrUtQ0FGHPSFxfSX2Ltmg__previewthumb/img/RCRV--wd_DMaRk8ltLr6pTZOw0A=/fit-in/300x320/filters:strip_icc()/pic6411897.png',
  },
  {
    description:
      'Kitty-powered Russian roulette, NSFW edition. Not for kids, barely for adults.',
    id: '7567ec4b-b10c-48c5-9345-fc73c48a80a3',
    price: 20,
    title: 'Exploding Kittens: NSFW Edition',
    image:
      'https://cf.geekdo-images.com/_9v_15rJjapltOr0I74uJQ__previewthumb/img/RCGJ51dbsg6KbiJbn-XLU9Dwnh8=/fit-in/300x320/filters:strip_icc()/pic9005066.png',
  },
  {
    description:
      'Pair caption cards with photo cards to create the funniest meme. Judge rotates every round.',
    id: '7567ec4b-b10c-48c5-9345-fc73348a80a1',
    price: 30,
    title: 'What Do You Meme?',
    image:
      'https://upload.wikimedia.org/wikipedia/commons/thumb/1/18/What_Do_You_Meme%3F_card_game_box.jpg/330px-What_Do_You_Meme%3F_card_game_box.jpg',
  },
  {
    description:
      'Vote on which of your friends is most likely to do something terrible. Then defend yourself.',
    id: '7567ec4b-b10c-48c5-9445-fc73c48a80a2',
    price: 25,
    title: 'Bad People',
  },
  {
    description:
      "Build the perfect date out of good traits, then sabotage everyone else's with red flags.",
    id: '7567ec4b-b10c-45c5-9345-fc73c48a80a1',
    price: 20,
    title: 'Red Flags',
  },
  {
    description:
      'Hidden-role deduction for 5-10 players. Liberals vs. fascists, and nobody trusts anybody.',
    id: '8a1f2c3d-4e5f-4a6b-9c7d-0e1f2a3b4c5d',
    price: 35,
    title: 'Secret Hitler',
    image:
      'https://cf.geekdo-images.com/NSHhYZa7alkBYHqKzVwSIQ__previewthumb/img/A2QIabsEfgjR6Ag9Vft_2qaXDc0=/fit-in/300x320/filters:strip_icc()/pic9911416.jpg',
  },
  {
    description:
      'Build a fighter from absurd characters and powers, then argue why yours would win.',
    id: '9b2e3d4c-5f6a-4b7c-8d9e-1f2a3b4c5d6e',
    price: 22,
    title: 'Superfight',
  },
  {
    description:
      "Charades meets Taboo across three escalating rounds. The best party game you haven't played yet.",
    id: 'ac3f4e5d-6a7b-4c8d-9eaf-2a3b4c5d6e7f',
    price: 18,
    title: 'Monikers',
    image:
      'https://cf.geekdo-images.com/XvWGuvDebUB5Vht9x00ZMg__previewthumb/img/Ff_j8xo_40ox4RUNoDq5PxsiNNk=/fit-in/300x320/filters:strip_icc()/pic9147640.png',
  },
];
