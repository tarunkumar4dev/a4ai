// src/context/CoinContext.tsx
import React, { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import { normalizeEventType, type CoinEventType } from '@/lib/coinRules';
import { useAuth } from '@/providers/AuthProvider';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isValidUUID = (id?: string | null): boolean => !!id && UUID_REGEX.test(id);


export interface CoinTransaction {
  id: string;
  userId: string;
  type: 'earn' | 'spend';
  eventType?: CoinEventType | string;
  source?: string;
  questionId?: number | null;
  sessionId?: string | null;
  amount: number;
  description: string;
  contestId?: string;
  createdAt: string;
}

export interface CoinSummarySnapshot {
  practiceCoins: number;
  practiceSolved: number;
}

interface Voucher {
  id: string;
  brand: string;
  name: string;
  description: string;
  coinsRequired: number;
  value: string;
  category: 'shopping' | 'food' | 'entertainment' | 'education' | 'gaming';
  popularity: 'trending' | 'popular' | 'regular';
  validity: string;
  image: string;
}

interface CoinContextType {
  coins: number;
  /** The balance actually read from profiles.coins; null while loading or when it could not be read. */
  balance: number | null;
  /** profiles.total_coins_earned as read; null when unknown. */
  earned: number | null;
  totalEarned: number;
  transactions: CoinTransaction[];
  vouchers: Voucher[];
  coinSummary: CoinSummarySnapshot | null;
  refreshCoins: () => Promise<void>;
  applyCoinSnapshot: (newBalance: number, newTotalEarned?: number) => void;
  addCoins: (amount: number, description: string, contestId?: string) => void;
  spendCoins: (amount: number, description: string) => boolean;
  redeemVoucher: (voucherId: string) => Promise<boolean>;
  isLoading: boolean;
}

const CoinContext = createContext<CoinContextType | undefined>(undefined);

interface CoinProviderProps {
  children: ReactNode;
}

export const CoinProvider: React.FC<CoinProviderProps> = ({ children }) => {
  const [coins, setCoins] = useState(0);
  const [balance, setBalance] = useState<number | null>(null);
  const [earned, setEarned] = useState<number | null>(null);
  const [totalEarned, setTotalEarned] = useState(0);
  const [transactions, setTransactions] = useState<CoinTransaction[]>([]);
  const [coinSummary, setCoinSummary] = useState<CoinSummarySnapshot | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const queryClient = useQueryClient();

  // Indian brand vouchers specifically for students
  const [vouchers] = useState<Voucher[]>([
    {
      id: 'amazon-100',
      brand: 'Amazon',
      name: 'Amazon Gift Card',
      description: '₹100 Amazon shopping voucher',
      coinsRequired: 1000,
      value: '₹100',
      category: 'shopping',
      popularity: 'trending',
      validity: '3 months',
      image: '🛍️'
    },
    {
      id: 'flipkart-150',
      brand: 'Flipkart',
      name: 'Flipkart Super Coin',
      description: '₹150 Flipkart shopping voucher',
      coinsRequired: 1200,
      value: '₹150',
      category: 'shopping',
      popularity: 'trending',
      validity: '3 months',
      image: '📦'
    },
    {
      id: 'ajio-200',
      brand: 'AJIO',
      name: 'AJIO Fashion Voucher',
      description: '₹200 AJIO fashion shopping',
      coinsRequired: 1500,
      value: '₹200',
      category: 'shopping',
      popularity: 'popular',
      validity: '2 months',
      image: '👕'
    },
    {
      id: 'myntra-250',
      brand: 'Myntra',
      name: 'Myntra Fashion Cash',
      description: '₹250 Myntra fashion voucher',
      coinsRequired: 1800,
      value: '₹250',
      category: 'shopping',
      popularity: 'popular',
      validity: '2 months',
      image: '👗'
    },
    {
      id: 'swiggy-100',
      brand: 'Swiggy',
      name: 'Swiggy Food Money',
      description: '₹100 Swiggy food delivery',
      coinsRequired: 800,
      value: '₹100',
      category: 'food',
      popularity: 'trending',
      validity: '1 month',
      image: '🍕'
    },
    {
      id: 'zomato-150',
      brand: 'Zomato',
      name: 'Zomato Dining Cash',
      description: '₹150 Zomato food voucher',
      coinsRequired: 1000,
      value: '₹150',
      category: 'food',
      popularity: 'popular',
      validity: '1 month',
      image: '🍔'
    },
    {
      id: 'book-300',
      brand: 'Amazon Books',
      name: 'Book Shopping Voucher',
      description: '₹300 for educational books',
      coinsRequired: 2000,
      value: '₹300',
      category: 'education',
      popularity: 'regular',
      validity: '6 months',
      image: '📚'
    },
    {
      id: 'byjus-500',
      brand: 'BYJU\'S',
      name: 'BYJU\'S Learning',
      description: '₹500 learning course discount',
      coinsRequired: 3000,
      value: '₹500',
      category: 'education',
      popularity: 'popular',
      validity: '6 months',
      image: '🎓'
    },
    {
      id: 'netflix-199',
      brand: 'Netflix',
      name: 'Netflix Mobile Plan',
      description: '1 month Netflix mobile plan',
      coinsRequired: 1500,
      value: '₹199',
      category: 'entertainment',
      popularity: 'trending',
      validity: '1 month',
      image: '🎬'
    },
    {
      id: 'spotify-99',
      brand: 'Spotify',
      name: 'Spotify Premium',
      description: '1 month Spotify Premium',
      coinsRequired: 800,
      value: '₹99',
      category: 'entertainment',
      popularity: 'popular',
      validity: '1 month',
      image: '🎵'
    },
    {
      id: 'pubg-200',
      brand: 'PUBG',
      name: 'PUBG UC Voucher',
      description: '200 PUBG Unknown Cash',
      coinsRequired: 1200,
      value: '200 UC',
      category: 'gaming',
      popularity: 'trending',
      validity: 'Instant',
      image: '🎮'
    },
    {
      id: 'freefire-150',
      brand: 'Free Fire',
      name: 'Free Fire Diamonds',
      description: '150 Free Fire diamonds',
      coinsRequired: 1000,
      value: '150 Diamonds',
      category: 'gaming',
      popularity: 'popular',
      validity: 'Instant',
      image: '💎'
    },
    {
      id: 'croma-500',
      brand: 'Croma',
      name: 'Croma Electronics',
      description: '₹500 electronics voucher',
      coinsRequired: 3500,
      value: '₹500',
      category: 'shopping',
      popularity: 'regular',
      validity: '3 months',
      image: '📱'
    },
    {
      id: 'bigbasket-300',
      brand: 'BigBasket',
      name: 'BigBasket Grocery',
      description: '₹300 grocery shopping',
      coinsRequired: 2000,
      value: '₹300',
      category: 'food',
      popularity: 'regular',
      validity: '2 months',
      image: '🛒'
    },
    {
      id: 'dominos-200',
      brand: 'Domino\'s',
      name: 'Domino\'s Pizza',
      description: '₹200 pizza voucher',
      coinsRequired: 1200,
      value: '₹200',
      category: 'food',
      popularity: 'popular',
      validity: '1 month',
      image: '🍕'
    }
  ]);

  const { user } = useAuth();
  const userId = user?.id;

  const applyCoinSnapshot = useCallback((newBalance: number, newTotalEarned?: number) => {
    setBalance(newBalance);
    setCoins(newBalance);
    if (typeof newTotalEarned === 'number') {
      setEarned(newTotalEarned);
      setTotalEarned(newTotalEarned);
    }
    if (userId) {
      queryClient.invalidateQueries({ queryKey: ['student', userId, 'coins'] });
    }
  }, [queryClient, userId]);

  const loadCoinData = useCallback(async () => {
    if (!userId || !isValidUUID(userId)) {
      setBalance(null);
      setEarned(null);
      setCoins(0);
      setTotalEarned(0);
      setTransactions([]);
      setCoinSummary(null);
      setIsLoading(false);
      return;
    }

    try {
      const { data: profile, error } = await supabase
        .from('profiles')
        .select('coins, total_coins_earned')
        .eq('id', userId)
        .single();

      if (error) {
        setBalance(null);
        setEarned(null);
        setCoins(0);
        setTotalEarned(0);
      } else {
        const nextBal = typeof profile?.coins === 'number' ? profile.coins : 0;
        const nextEarned =
          typeof profile?.total_coins_earned === 'number'
            ? profile.total_coins_earned
            : nextBal;
        setBalance(nextBal);
        setEarned(nextEarned);
        setCoins(nextBal);
        setTotalEarned(nextEarned);
      }

      // Extended ledger columns (migration 42) with graceful fallback to legacy columns.
      let txData: Record<string, unknown>[] | null = null;
      const extRes = await supabase
        .from('coin_transactions')
        .select('id, user_id, type, event_type, source, question_id, session_id, amount, description, contest_id, created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(25);

      if (extRes.error) {
        const legacyRes = await supabase
          .from('coin_transactions')
          .select('id, user_id, type, amount, description, contest_id, created_at')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(25);
        if (!legacyRes.error) txData = legacyRes.data as Record<string, unknown>[] | null;
      } else {
        txData = extRes.data as Record<string, unknown>[] | null;
      }

      if (txData) {
        setTransactions(
          txData.map((tx) => ({
            id: String(tx.id ?? ''),
            userId: String(tx.user_id ?? userId),
            type: tx.type === 'spend' || Number(tx.amount ?? 0) < 0 ? 'spend' : 'earn',
            eventType: normalizeEventType(
              typeof tx.event_type === 'string' ? tx.event_type : undefined,
              typeof tx.type === 'string' ? tx.type : undefined,
              Number(tx.amount ?? 0),
            ),
            source: typeof tx.source === 'string' ? tx.source : undefined,
            questionId: typeof tx.question_id === 'number' ? tx.question_id : null,
            sessionId: typeof tx.session_id === 'string' ? tx.session_id : null,
            amount: Number(tx.amount ?? 0),
            description: String(tx.description ?? ''),
            contestId: typeof tx.contest_id === 'string' ? tx.contest_id : undefined,
            createdAt: String(tx.created_at ?? ''),
          }))
        );
      }

      // Best-effort RPC reconciliation snapshot (harmless if RPC missing or empty on mocks)
      try {
        const { data: rpcSummary } = await supabase.rpc('get_my_coin_summary');
        if (rpcSummary && typeof rpcSummary === 'object' && typeof (rpcSummary as Record<string, unknown>).balance === 'number') {
          const s = rpcSummary as Record<string, unknown>;
          const bal = Number(s.balance);
          const tot = Number(s.total_earned ?? bal);
          setBalance(bal);
          setCoins(bal);
          setEarned(tot);
          setTotalEarned(tot);
          setCoinSummary({
            practiceCoins: Number(s.practice_coins ?? 0),
            practiceSolved: Number(s.practice_solved ?? 0),
          });
        }
      } catch {
        // Ignore when get_my_coin_summary is unavailable in older envs/mocks
      }
    } catch (error) {
      console.error('Error loading coin data:', error);
      setBalance(null);
      setEarned(null);
      setCoins(0);
      setTotalEarned(0);
    } finally {
      setIsLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    setBalance(null); // never show the previous user's balance on a shared device
    setEarned(null);
    setTransactions([]);
    setCoinSummary(null);
    if (userId) {
      setIsLoading(true);
      void loadCoinData();
    } else {
      setCoins(0);
      setTotalEarned(0);
      setIsLoading(false);
    }
  }, [userId, loadCoinData]);

  // Client-side coin tampering mutations are intentionally disabled: all real coin
  // credits/debits MUST occur inside trusted Postgres RPCs (migration 30/42).
  const addCoins = useCallback(() => {
    console.warn('Direct client coin updates are disabled; coins are awarded server-side only.');
    void loadCoinData();
  }, [loadCoinData]);

  const spendCoins = useCallback((): boolean => {
    console.warn('Direct client coin spending is disabled.');
    void loadCoinData();
    return false;
  }, [loadCoinData]);

  const redeemVoucher = useCallback(async (): Promise<boolean> => {
    return false;
  }, []);

  const value: CoinContextType = {
    coins,
    balance,
    earned,
    totalEarned,
    transactions,
    vouchers,
    coinSummary,
    refreshCoins: loadCoinData,
    applyCoinSnapshot,
    addCoins,
    spendCoins,
    redeemVoucher,
    isLoading
  };

  return (
    <CoinContext.Provider value={value}>
      {children}
    </CoinContext.Provider>
  );
};

export const useCoins = (): CoinContextType => {
  const context = useContext(CoinContext);
  if (context === undefined) {
    throw new Error('useCoins must be used within a CoinProvider');
  }
  return context;
};

export default CoinContext;