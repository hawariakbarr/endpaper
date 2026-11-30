import type {
  BirthdayStoryMeta,
  Book,
  Collection,
  JournalPage,
  ReadingSession
} from "@/types/library";

export interface BirthdayConfig {
  libraryTitle: string;
  librarySublabel: string;
  recipientName: string;
  editionDate: string;
  colophon: string;
  letterGreeting: string;
  letterParagraphs: string[];
  letterSignoff: string;
  letterSender: string;
}

/**
 * Edit this file before gifting to Mila to customize her birthday letter,
 * edition date, and starter bookshelf.
 */
export const BIRTHDAY_CONFIG: BirthdayConfig = {
  libraryTitle: "Endpaper",
  librarySublabel: "PERSONAL LIBRARY & NOTEBOOK",
  recipientName: "Mila",
  editionDate: "BIRTHDAY EDITION",
  colophon: "ENDPAPER · MADE FOR QUIET PAGES & LATE-NIGHT KINDLE CHAPTERS.",
  letterGreeting: "Selamat ulang tahun, Mila.",
  letterParagraphs: [
    "Aku tau kamu selalu punya buku yang sedang dibaca. Kadang buku fisik di meja, Kindle yang gatau udah berapa lama kebuka, atau iPad yang sesekali jadi tempat melanjutkan cerita. Jadi, aku pikir udah waktunya kamu punya satu rak buku sendiri. Bedanya, kali ini raknya ada di sini.",
    "Aku bikin ini karena aku tau membaca adalah salah satu hal yang paling kamu suka. Tapi belakangan, ada banyak hal yang berubah. Sejak menjadi Ibu, rasanya hampir semua waktu, tenaga, dan perhatian harus dibagi untuk seseorang yang sekarang menjadi prioritas utama kita. Bahkan untuk sekadar duduk tenang dan membaca beberapa halaman pun perlu perjuangan dan penjadwalan yang ga kalah rumit dengan kerja di bri-bri.",
    "Dan aku tau, terutama untukmu, menjadi Ibu bukan pekerjaan yang punya jam pulang.",
    "Tapi di tengah semua itu, aku harap kamu tidak kehilangan waktu untuk menjadi dirimu sendiri. Bukan hanya sebagai Ibu, bukan hanya sebagai pasangan, tapi juga sebagai Mila yang suka membaca, menemukan cerita baru, mencatat hal-hal kecil, dan sesekali tenggelam dalam pikirannya sendiri, dan di satu sisi aku juga selalu excited untuk mendengarkan review buku buku yang udah kamu baca karena itu selalu jadi moment yang menyenangkan.",
    "Makanya aku membuat rak kecil ini. Supaya kamu bisa menyimpan buku-buku yang udah dibaca, sedang dibaca, atau masih masuk daftar panjang yang entah kapan sempat diselesaikan. Kamu juga bisa menulis ulasan, mencoret-coret halaman, atau sekadar menuangkan pikiran yang tiba-tiba muncul.",
    "Ada satu buku khusus bernama *Mila's Journal* juga. Untuk hal-hal yang mungkin ga perlu punya judul, tidak harus selesai, dan ga harus dibaca siapa-siapa.",
    "Aku gatau seberapa sering kamu akan membuka rak ini nantinya. Mungkin setiap hari, mungkin hanya ketika ada sedikit waktu di sela-sela kesibukan. Gapapa. Ga ada target membaca, ga ada juga deadline.",
    "Aku cuma berharap tempat kecil ini bisa memberimu sedikit ruang untuk kembali menikmati hal yang kamu suka. Sebab aku percaya, menjadi Ibu memang akan selalu menjadi bagian besar dari dirimu, tapi bukan berarti bagian dirimu yang lain harus ikut tertinggal.",
    "Semoga di antara banyak cerita yang sedang kita jalani sekarang, kamu tetap punya waktu untuk membaca ceritamu sendiri.",
    "Selamat ulang tahun. Semoga selalu ada waktu untuk dirimu sendiri, bahkan ketika dunia sedang begitu sibuk membutuhkanmu."
  ],
  letterSignoff: "Dengan sayang,",
  letterSender: "Untuk Mila."
};

export const BIRTHDAY_EDITION_BOOK_ID = "milas-birthday-edition";

export const BIRTHDAY_CLOTH_SWATCHES: Array<{
  id: string;
  label: string;
  color: string;
  textColor: string;
}> = [
  { id: "terracotta", label: "Terracotta", color: "#B85D3B", textColor: "#FAF8F3" },
  { id: "cobalt", label: "Deep Cobalt", color: "#263B59", textColor: "#F4F2ED" },
  { id: "sage", label: "Sage Linen", color: "#4D6B57", textColor: "#F4F2ED" },
  { id: "charcoal", label: "Warm Charcoal", color: "#2D2824", textColor: "#F4F0E8" },
  { id: "cream", label: "Archival Cream", color: "#E6DCCB", textColor: "#231F1B" }
];

export const BIRTHDAY_STORY_PRESET_QUOTES: Array<{
  label: string;
  text: string;
}> = [
  {
    label: "Ceritamu Sendiri",
    text: "Semoga di antara banyak cerita yang sedang kita jalani sekarang, kamu tetap punya waktu untuk membaca ceritamu sendiri."
  },
  {
    label: "Ruang Untukmu",
    text: "Selamat ulang tahun. Semoga selalu ada waktu untuk dirimu sendiri, bahkan ketika dunia sedang begitu sibuk membutuhkanmu."
  },
  {
    label: "Rak Kecil Ini",
    text: "Aku percaya, menjadi Ibu memang akan selalu menjadi bagian besar dari dirimu, tapi bukan berarti bagian dirimu yang lain harus ikut tertinggal."
  }
];

export const DEFAULT_BIRTHDAY_STORY_META: BirthdayStoryMeta = {
  editionSubtitle: "1st December · Birthday Edition",
  byline: "A Story of You",
  chapterNumber: "",
  specDate: "1 DECEMBER",
  specEdition: "LIMITED EDITION",
  specGenre: "WIFE · MOTHER · READER",
  dedicationQuote: BIRTHDAY_STORY_PRESET_QUOTES[0].text,
  photoFocusX: 50,
  photoFocusY: 38,
  photoZoom: 1,
  preferredTemplate: "cover",
  preferredCardTheme: "paper"
};

export function buildBirthdayEditionBook(now = new Date().toISOString()): Book {
  return {
    id: BIRTHDAY_EDITION_BOOK_ID,
    title: "For Mila",
    subtitle: DEFAULT_BIRTHDAY_STORY_META.editionSubtitle,
    authors: [DEFAULT_BIRTHDAY_STORY_META.byline],
    synopsis:
      "A collector's hardcover keepsake bound for December 1. Upload Mila's portrait, customize her birthday edition details, and export 1080×1920 editorial cards ready for Instagram Stories.",
    publishedYear: 2026,
    pageCount: 1,
    language: "id",
    categories: ["Birthday Edition"],
    collectionIds: [],
    coverUrl: undefined,
    spineColor: "#B85D3B",
    spineTextColor: "#FAF8F3",
    status: "reading",
    format: "physical",
    isFavorite: true,
    isPersonalJournal: false,
    isBirthdayEdition: true,
    birthdayStoryMeta: { ...DEFAULT_BIRTHDAY_STORY_META },
    progressMode: "pages",
    currentPage: 1,
    percentComplete: 100,
    source: "starter",
    createdAt: now,
    updatedAt: now
  };
}

const SEED_TS = "2026-11-24T00:00:00.000Z";

export const STARTER_COLLECTIONS: Collection[] = [
  {
    id: "col-cozy-tokyo",
    name: "Cozy Tokyo",
    color: "#B85D3B",
    description: "Quiet cafes, secondhand bookshops, and Tokyo nights.",
    createdAt: SEED_TS,
    updatedAt: SEED_TS
  },
  {
    id: "col-historical-memory",
    name: "Historical & Memory",
    color: "#263B59",
    description: "Generational sagas and stories shaped by history.",
    createdAt: SEED_TS,
    updatedAt: SEED_TS
  }
];

export const STARTER_BOOKS: Book[] = [
  {
    id: "milas-journal",
    title: "Mila's Journal",
    subtitle: "RANDOM NOTES & EVERYDAY PAGES",
    authors: ["Mila"],
    synopsis:
      "A permanent linen-bound notebook pinned to the front of your shelf. Open any page to write random thoughts, paste lines that stayed with you, or sketch margin notes with your pen.",
    publishedYear: 2026,
    pageCount: 240,
    language: "id",
    categories: ["Personal Journal"],
    collectionIds: [],
    coverUrl: undefined,
    spineColor: "#1F3FB0",
    spineTextColor: "#F4F2ED",
    status: "reading",
    format: "physical",
    isFavorite: true,
    isPersonalJournal: true,
    progressMode: "pages",
    currentPage: 1,
    percentComplete: 1,
    source: "starter",
    createdAt: SEED_TS,
    updatedAt: SEED_TS
  },
  {
    id: "book-before-the-coffee-gets-cold",
    title: "Before the Coffee Gets Cold",
    subtitle: "A NOVEL",
    authors: ["Toshikazu Kawaguchi"],
    synopsis:
      "In a small back alley in Tokyo, a modest cafe offers its patrons a singular chance to travel back in time, bound by strict rules: you must return before the coffee grows cold.",
    publishedYear: 2015,
    pageCount: 213,
    isbn: "9781529029581",
    language: "en",
    categories: ["Fiction", "Japanese Literature"],
    genre: "Japanese and Asian Lit",
    collectionIds: ["col-cozy-tokyo"],
    coverUrl: "https://covers.openlibrary.org/b/isbn/9781529029581-L.jpg",
    spineColor: "#8A4B38",
    spineTextColor: "#F4F2ED",
    status: "reading",
    format: "kindle",
    isFavorite: true,
    isPersonalJournal: false,
    progressMode: "percent",
    currentPage: 132,
    percentComplete: 62,
    rating: 5,
    startedAt: "2026-11-12",
    source: "starter",
    createdAt: SEED_TS,
    updatedAt: SEED_TS
  },
  {
    id: "book-pachinko",
    title: "Pachinko",
    subtitle: "FOUR GENERATIONS OF RESILIENCE",
    authors: ["Min Jin Lee"],
    synopsis:
      "Beginning in early twentieth-century Korea with Sunja, the adored daughter of a boardinghouse keeper, this sweeping saga follows four generations of a Korean family making a life in Japan.",
    publishedYear: 2017,
    pageCount: 490,
    isbn: "9781455563920",
    language: "en",
    categories: ["Historical Fiction", "Literary"],
    genre: "Historical",
    collectionIds: ["col-historical-memory"],
    coverUrl: "https://covers.openlibrary.org/b/isbn/9781455563920-L.jpg",
    spineColor: "#263B59",
    spineTextColor: "#F4F2ED",
    status: "finished",
    format: "physical",
    isFavorite: true,
    isPersonalJournal: false,
    progressMode: "pages",
    currentPage: 490,
    percentComplete: 100,
    rating: 5,
    startedAt: "2026-09-04",
    finishedAt: "2026-10-02",
    source: "starter",
    createdAt: SEED_TS,
    updatedAt: SEED_TS
  },
  {
    id: "book-days-at-the-morisaki-bookshop",
    title: "Days at the Morisaki Bookshop",
    subtitle: "JIMBOCHO, TOKYO",
    authors: ["Satoshi Yagisawa"],
    synopsis:
      "Heartbroken and adrift, twenty-five-year-old Takako accepts her eccentric uncle's offer to live rent-free above his secondhand bookshop in Tokyo's historic book district.",
    publishedYear: 2010,
    pageCount: 160,
    isbn: "9780063278677",
    language: "en",
    categories: ["Fiction", "Books About Books"],
    genre: "Japanese and Asian Lit",
    collectionIds: ["col-cozy-tokyo"],
    coverUrl: "https://covers.openlibrary.org/b/isbn/9780063278677-L.jpg",
    spineColor: "#3D5A47",
    spineTextColor: "#F4F2ED",
    status: "finished",
    format: "both",
    isFavorite: true,
    isPersonalJournal: false,
    progressMode: "pages",
    currentPage: 160,
    percentComplete: 100,
    rating: 4,
    startedAt: "2026-10-14",
    finishedAt: "2026-10-21",
    source: "starter",
    createdAt: SEED_TS,
    updatedAt: SEED_TS
  },
  {
    id: "book-norwegian-wood",
    title: "Norwegian Wood",
    subtitle: "MEMORY & LOSS",
    authors: ["Haruki Murakami"],
    synopsis:
      "Toru, a quiet college student in late-1960s Tokyo, recalls the haunting first love and fragile friendships that shaped his youth whenever he hears an old Beatles melody.",
    publishedYear: 1987,
    pageCount: 296,
    isbn: "9780375704024",
    language: "en",
    categories: ["Literary Fiction", "Classics"],
    genre: "Literary Fiction",
    collectionIds: ["col-cozy-tokyo"],
    coverUrl: "https://covers.openlibrary.org/b/isbn/9780375704024-L.jpg",
    spineColor: "#9E2A2B",
    spineTextColor: "#F4F2ED",
    status: "want_to_read",
    format: "kindle",
    isFavorite: false,
    isPersonalJournal: false,
    progressMode: "percent",
    currentPage: 0,
    percentComplete: 0,
    source: "starter",
    createdAt: SEED_TS,
    updatedAt: SEED_TS
  },
  {
    id: "book-laut-bercerita",
    title: "Laut Bercerita",
    subtitle: "NOVEL",
    authors: ["Leila S. Chudori"],
    synopsis:
      "Berlatar Jakarta 1998 dan tahun-tahun sesudahnya, kisah Biru Laut dan keluarganya merangkai ingatan tentang persahabatan, kehilangan, dan keteguhan orang-orang yang terus mencari keadilan.",
    publishedYear: 2017,
    pageCount: 379,
    isbn: "9786024246945",
    language: "id",
    categories: ["Indonesian Literature", "Historical Fiction"],
    genre: "Japanese and Asian Lit",
    collectionIds: ["col-historical-memory"],
    coverUrl: "https://covers.openlibrary.org/b/isbn/9786024246945-L.jpg",
    spineColor: "#254E5A",
    spineTextColor: "#F4F2ED",
    status: "finished",
    format: "physical",
    isFavorite: true,
    isPersonalJournal: false,
    progressMode: "pages",
    currentPage: 379,
    percentComplete: 100,
    rating: 5,
    startedAt: "2026-08-03",
    finishedAt: "2026-08-19",
    source: "starter",
    createdAt: SEED_TS,
    updatedAt: SEED_TS
  }
];

export const STARTER_JOURNAL_PAGES: JournalPage[] = [
  {
    id: "page-milas-journal-1",
    bookId: "milas-journal",
    pageNumber: 1,
    entryDate: "2026-11-24",
    title: "First page of a new year",
    paperStyle: "dots",
    bodyText:
      "Hal-hal kecil yang ingin tetap diingat tahun ini:\n\n- Membaca pelan tanpa buru-buru mengejar angka.\n- Menyimpan kalimat yang membuat berhenti sejenak di Kindle sebelum lupa.\n- Menulis catatan pinggir pakai pen kapan pun kepala sedang penuh.",
    inkStrokes: [],
    spatialNotes: [
      {
        id: "note-seed-1",
        xPct: 62,
        yPct: 66,
        widthPct: 30,
        text: "Beli teh chamomile lagi untuk baca malam.",
        color: "#1F3FB0",
        sourceStrokeIds: [],
        showOriginalInk: false,
        createdAt: SEED_TS,
        updatedAt: SEED_TS
      }
    ],
    quotes: [],
    mood: "Calm",
    createdAt: SEED_TS,
    updatedAt: SEED_TS
  },
  {
    id: "page-coffee-1",
    bookId: "book-before-the-coffee-gets-cold",
    pageNumber: 1,
    entryDate: "2026-11-18",
    title: "Halfway through the cafe",
    paperStyle: "ruled",
    bodyText:
      "Yang paling menarik justru aturannya: kembali ke masa lalu tidak pernah mengubah kenyataan hari ini, tapi mengubah hati orang yang duduk di kursi itu.\n\nBab tentang surat yang tidak sempat dibaca terasa sangat pelan dan hangat.",
    inkStrokes: [],
    spatialNotes: [
      {
        id: "note-coffee-1",
        xPct: 58,
        yPct: 48,
        widthPct: 32,
        text: "Baca ulang bab 3 saat hujan.",
        color: "#1F3FB0",
        sourceStrokeIds: [],
        showOriginalInk: false,
        createdAt: SEED_TS,
        updatedAt: SEED_TS
      }
    ],
    quotes: [
      {
        id: "quote-coffee-1",
        text: "At the end of the day, whether one returns to the past or travels to the future, the present does not change.",
        location: "Kindle Loc. 1420 (62%)",
        source: "kindle",
        createdAt: SEED_TS
      }
    ],
    mood: "Wistful",
    createdAt: SEED_TS,
    updatedAt: SEED_TS
  },
  {
    id: "page-morisaki-1",
    bookId: "book-days-at-the-morisaki-bookshop",
    pageNumber: 1,
    entryDate: "2026-10-21",
    title: "Jimbocho notes",
    paperStyle: "plain",
    bodyText:
      "Buku yang rasanya seperti sore tenang di toko buku bekas. Tidak ada drama besar, hanya bau kertas tua, kopi di kafe sebelah, dan pelan-pelan belajar menyukai hidup sendiri lagi.",
    inkStrokes: [],
    spatialNotes: [],
    quotes: [
      {
        id: "quote-morisaki-1",
        text: "There is nothing quite like the quiet company of books that have already belonged to someone else.",
        location: "Page 84",
        source: "manual",
        createdAt: SEED_TS
      }
    ],
    mood: "Warm",
    createdAt: SEED_TS,
    updatedAt: SEED_TS
  }
];

export const STARTER_SESSIONS: ReadingSession[] = [
  {
    id: "sess-1",
    bookId: "book-before-the-coffee-gets-cold",
    sessionDate: "2026-11-15",
    pagesDelta: 24,
    percentDelta: 11,
    durationSeconds: 1800,
    note: "Kindle before sleep",
    createdAt: SEED_TS
  },
  {
    id: "sess-2",
    bookId: "book-before-the-coffee-gets-cold",
    sessionDate: "2026-11-18",
    pagesDelta: 32,
    percentDelta: 15,
    durationSeconds: 2400,
    note: "Finished chapter 2",
    createdAt: SEED_TS
  },
  {
    id: "sess-3",
    bookId: "book-before-the-coffee-gets-cold",
    sessionDate: "2026-11-22",
    pagesDelta: 28,
    percentDelta: 13,
    durationSeconds: 2100,
    note: "Evening tea",
    createdAt: SEED_TS
  },
  {
    id: "sess-4",
    bookId: "book-days-at-the-morisaki-bookshop",
    sessionDate: "2026-10-21",
    pagesDelta: 46,
    percentDelta: 29,
    durationSeconds: 3300,
    note: "Finished the book",
    createdAt: SEED_TS
  }
];
