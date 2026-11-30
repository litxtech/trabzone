/** Türk Tarih Atlası — tarihî Türk başkentleri / yönetim merkezleri. */

export type HistoryPeriod = {
  key: string;
  label: string;
};

export type HistoryState = {
  id: string;
  name: string;
  period: string;
  start_year: number | null;
  end_year: number | null;
};

/** Başkentlik sınıfı: capital = resmî, seat = dönemsel/alternatif, center = yönetim merkezi. */
export type CapitalStatus = 'capital' | 'seat' | 'center';

export type HistoryCapitalLink = {
  state_id: string;
  state_name: string;
  state_period: string;
  state_start: number | null;
  state_end: number | null;
  start_year: number | null;
  end_year: number | null;
  status: CapitalStatus;
  rulers: string[];
  period: string;
};

export type HistoryCity = {
  id: string;
  slug: string;
  name: string;
  historical_name: string | null;
  modern_name: string | null;
  country: string;
  lat: number;
  lng: number;
  description: string | null;
  importance: string;
  image_url: string | null;
  sources: { label: string; url?: string }[];
  verified: boolean;
  capitals: HistoryCapitalLink[];
};

export type HistoryAtlas = {
  states: HistoryState[];
  cities: HistoryCity[];
};
