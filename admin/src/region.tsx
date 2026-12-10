import { useEffect, useState } from 'react';
import { supabase, type Office, type Profile } from './supabase';

export type Region = 'ALL' | 'UK' | 'IN';
export const REGION_LABEL: Record<Region, string> = { ALL: 'All regions', UK: '🇬🇧 UK (Telford)', IN: '🇮🇳 India' };

/** Offices + profiles, so any page can tell which region a person or record belongs to. */
export function useDirectory() {
  const [offices, setOffices] = useState<Office[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  useEffect(() => {
    supabase.from('offices').select('*').order('name').then(({ data }) => setOffices((data as Office[]) ?? []));
    supabase.from('profiles').select('*').order('full_name').then(({ data }) => setProfiles((data as Profile[]) ?? []));
  }, []);
  const countryOfOffice = (id: string | null | undefined) => offices.find((o) => o.id === id)?.country;
  const countryOfUser = (uid: string) => countryOfOffice(profiles.find((p) => p.id === uid)?.office_id);
  const match = (region: Region, c: 'UK' | 'IN' | undefined) => region === 'ALL' || c === region;
  return { offices, profiles, countryOfOffice, countryOfUser, match };
}

export function RegionTabs({ value, onChange, all = true }: { value: Region; onChange: (r: Region) => void; all?: boolean }) {
  const items: Region[] = all ? ['ALL', 'UK', 'IN'] : ['UK', 'IN'];
  return (
    <div className="tabs">
      {items.map((r) => (
        <button key={r} className={value === r ? 'tab on' : 'tab'} onClick={() => onChange(r)}>{REGION_LABEL[r]}</button>
      ))}
    </div>
  );
}
