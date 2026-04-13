import React, { useState, useEffect, useMemo, useRef } from 'react';
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, onAuthStateChanged, signInWithCustomToken } from 'firebase/auth';
import { getFirestore, doc, setDoc, getDoc } from 'firebase/firestore';
import { Chart, registerables } from 'chart.js';

import { 
  LayoutDashboard, ShieldAlert, 
  CheckCircle, Upload, ChevronRight, ChevronLeft, TrendingUp, Globe, Wallet, 
  AlertTriangle, Menu, Cpu, Loader2, 
  Target, Activity, Camera, Check, ListChecks, RefreshCw, ArrowRight, Newspaper, HelpCircle
} from 'lucide-react';

Chart.register(...registerables);

/**
 * --- 退休投資免操心顧問 v19.6.1-PROD-FINAL ---
 * [版本統一宣告] 此為唯一指定的上線版本 (src/App.jsx)。
 * 1. [SECURITY] 零硬編碼，100% 依賴 Vercel 環境變數，杜絕 GitHub 密鑰外洩。
 * 2. [COMPILER] 封裝 getEnv()，解決 Vite/es2015 import.meta 警告崩潰。
 * 3. [DATABASE] 導入 sanitizedAppId，解決 Firestore 路徑奇數 (7 segments) 錯誤。
 * 4. [RUNTIME] 確保 formatCurrencyMix 等所有輔助函式皆已正確掛載。
 */

const VERSION = "19.6.1-PROD-FINAL";
const EXPECTED_RETURN_ANNUAL = 0.07; 
const WITHDRAW_RATE_ANNUAL = 0.04; 
const COLORS = ['#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#A78BFA'];

const CORE_WHITELIST = [
    '0050', '006208', '006203', '006204',
    'VOO', 'SPY', 'IVV', 'VTI', 'VT', 'ITOT', 'QQQ',
    'TLT', 'IEF', 'SHY', 'GOVT', 'VGIT', 'EDV', 'BND',
    'IAU', 'GLD', 'SGOL', 'IBIT', 'FBTC',
    'BRK.B', 'BRK.A', 'CASH', 'USD', 'TWD',
    'A05143', 'A05144', 'A05148' 
];

const INITIAL_MARKET_DATA = {
  USD_TWD: 31.38, 
  BTC_USD: 103450.00,
  TAIEX: 31759.20,
  SP500: 6938.45,
  CHANGES: { fx: "+0.00%", btc: "+0.00%", tw: "+0.00%", sp: "+0.00%" }
};

// 🔥 安全讀取 Vercel 環境變數 (防編譯器崩潰機制)
const getEnv = (key) => {
  try {
    if (typeof import.meta !== 'undefined' && import.meta.env) {
      return import.meta.env[key];
    }
  } catch (e) {
    return undefined;
  }
  return undefined;
};

const firebaseConfig = {
  apiKey: getEnv('VITE_FIREBASE_API_KEY'),
  authDomain: getEnv('VITE_FIREBASE_AUTH_DOMAIN'),
  projectId: getEnv('VITE_FIREBASE_PROJECT_ID'),
  storageBucket: getEnv('VITE_FIREBASE_STORAGE_BUCKET'),
  messagingSenderId: getEnv('VITE_FIREBASE_MESSAGING_SENDER_ID'),
  appId: getEnv('VITE_FIREBASE_APP_ID')
};

// 預覽環境回退機制
if (typeof __firebase_config !== 'undefined') {
    Object.assign(firebaseConfig, JSON.parse(__firebase_config));
}

let app, auth, db;
try {
  // 確保有 apiKey 才初始化，避免在還沒設定環境變數時直接崩潰
  if (firebaseConfig.apiKey && firebaseConfig.apiKey !== 'YOUR_FIREBASE_API_KEY') {
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);
  }
} catch (error) {
  console.warn("Firebase 初始化提醒 (若尚未填寫金鑰為正常現象):", error);
}

// 🔥 自動修復 Firestore 路徑偶數限制
const rawAppId = typeof __app_id !== 'undefined' ? __app_id : 'vercel-prod-advisor';
const sanitizedAppId = rawAppId.replace(/\//g, '_');

// --- 全域輔助函式 ---
const parseMoney = (val) => {
  if (val === undefined || val === null || val === '') return 0;
  if (typeof val === 'number') return val;
  const cleanStr = String(val).replace(/[^0-9.-]/g, '');
  const num = parseFloat(cleanStr);
  return isNaN(num) ? 0 : num;
};

const formatInt = (val) => {
  const n = parseMoney(val);
  if (n === 0 && (val === undefined || val === null || val === '')) return '-';
  return Math.round(n).toLocaleString('en-US');
};

const formatPrice = (val) => {
    const n = parseMoney(val);
    if (n === 0) return '-';
    return n < 5000 
      ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) 
      : Math.round(n).toLocaleString('en-US');
};

const formatCurrencyMix = (twdVal, usdVal) => {
    const parts = [];
    if (twdVal > 0) parts.push(`NT$ ${formatInt(twdVal)}`);
    if (usdVal > 0) parts.push(`USD $${formatInt(usdVal)}`);
    return parts.length > 0 ? parts.join(' + ') : 'NT$ 0';
};

const extractJSON = (str) => {
  if (!str) return null;
  let cleanStr = str.replace(/```json/gi, '').replace(/```/g, '').trim();
  const arrayStart = cleanStr.indexOf('[');
  const objectStart = cleanStr.indexOf('{');
  let start = -1;
  let end = -1;
  if (arrayStart !== -1 && (objectStart === -1 || arrayStart < objectStart)) {
      start = arrayStart;
      end = cleanStr.lastIndexOf(']') + 1;
  } else if (objectStart !== -1) {
      start = objectStart;
      end = cleanStr.lastIndexOf('}') + 1;
  }
  if (start !== -1 && end !== -1 && end > start) {
      return cleanStr.substring(start, end);
  }
  return cleanStr; 
};

const fetchWithRetry = async (url, options, maxRetries = 3) => {
  for (let i = 0; i <= maxRetries; i++) {
    try {
      const response = await fetch(url, options);
      if (response.status === 429) {
        if (i === maxRetries) throw new Error("伺服器回應忙碌 (429)，請稍後再試。");
        await new Promise(r => setTimeout(r, 2000 + i * 1000));
        continue;
      }
      if (!response.ok) {
         const errData = await response.json().catch(() => ({}));
         throw new Error(errData.error?.message || `後端伺服器回應異常 (Status: ${response.status})`);
      }
      return response;
    } catch (e) {
      if (i === maxRetries) throw e;
      await new Promise(r => setTimeout(r, 2000 + i * 1000));
    }
  }
  throw new Error("網路連線或 API 請求失敗。");
};

const safeSetDoc = async (docRef, data, options) => {
  if (!db) return;
  const cleanData = JSON.parse(JSON.stringify(data)); 
  await setDoc(docRef, cleanData, options);
};

const App = () => {
  const [user, setUser] = useState(null);
  const [appState, setAppState] = useState('loading'); 
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [isSyncingPrices, setIsSyncingPrices] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [errorState, setErrorState] = useState(null);
  const [toast, setToast] = useState(null); 
  const [profile, setProfile] = useState({ birthYear: 1975, retireAge: 65, monthlyCash: 30000, currentSavings: 0, startDate: new Date().toISOString() });
  const [portfolio, setPortfolio] = useState({ TW: [], US: [] });
  const [uploadedFiles, setUploadedFiles] = useState([]);
  const [currentMonthIndex, setCurrentMonthIndex] = useState(1);
  const [viewingMonth, setViewingMonth] = useState(1);
  const [tasksChecked, setTasksChecked] = useState({});
  const [isNoAssetMode, setIsNoAssetMode] = useState(false);
  const [marketRisks, setMarketRisks] = useState([
    { t: "全球供應鏈", l: 3, desc: "AI 晶片需求強勁，建議透過大盤 ETF 分散單一風險。" },
    { t: "貨幣政策", l: 2, desc: "聯準會路徑明確，適合維持長天期美債配置鎖定收益。" },
    { t: "地緣政治", l: 4, desc: "地緣緊張支撐避險情緒，建議配置少量黃金 (IAU) 作為保險。" }
  ]);
  const [marketData, setMarketData] = useState(INITIAL_MARKET_DATA);
  const [activeTab, setActiveTab] = useState('TW');

  const chartRef = useRef(null);
  const chartInstance = useRef(null);

  const showToast = (msg, type = 'success') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3500);
  };

  const handleFileChange = (e) => {
    const files = Array.from(e.target.files);
    files.forEach(f => {
      const r = new FileReader();
      r.onloadend = () => {
        setUploadedFiles(prev => [...prev, r.result]);
      };
      r.readAsDataURL(f);
    });
    setErrorState(null); 
  };

  const handleToggleTask = (id) => {
    setTasksChecked(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const enforcePolicy = (assetsArray) => {
    const processed = assetsArray.map(item => {
        let id = String(item.id || '').toUpperCase().trim();
        let name = item.name || id; 
        
        const isTwFund = /^[A-Z]\d{5}$/.test(id);
        const isTwStock = /^\d{4,6}[A-Z]?$/.test(id);
        const market = (isTwFund || isTwStock) ? '國內' : '海外';

        let currency = 'TWD';
        if (market === '海外') currency = 'USD';

        let bucket = '股票'; 
        const isTwBondETF = /^\d{4,5}B$/.test(id);
        if (name.includes('債') || name.includes('Bond') || ['TLT','IEF','BND','GOVT'].some(k => id.includes(k)) || isTwBondETF) bucket = '債券';
        else if ((name.includes('黃金') || name.includes('Gold') || ['IAU','GLD','SGOL'].some(k => id.includes(k))) && !name.includes('基金')) bucket = '另類';
        else if (['BTC','BITO','IBIT','ETH'].some(k => id.includes(k))) bucket = '另類';
        else if (id === 'CASH' || name.includes('現金') || name.includes('Cash') || name.includes('Deposit')) bucket = '現金';

        let status = '核心續抱', reason = '符合核心資標準。', target = '-'; 
        const isCore = CORE_WHITELIST.some(coreId => id === coreId || id.startsWith(coreId));

        if (!isCore && bucket !== '現金') {
            status = '建議全數出清';
            if (bucket === '債券') {
                reason = '違反避險純度';
                target = 'TLT';
            } else if (bucket === '另類') {
                reason = '違反工具正確性'; target = 'IAU / IBIT';
            } else if (bucket === '股票') {
                if (name.includes('高股息')) reason = '違反指數化原則';
                else if (market === '國內' && !id.startsWith('005')) reason = '違反效率市場原則';
                else reason = '違反集中度風險原則';
                target = market === '國內' ? '0050' : 'VOO';
            }
        }
        
        return { 
            ...item, id, name, bucket, status, reason, target, market, currency,
            value: parseMoney(item.value), 
            cost: parseMoney(item.cost), 
            marketPrice: parseMoney(item.price || item.value)
        };
    });

    return { 
        TW: processed.filter(i => i.market === '國內'), 
        US: processed.filter(i => i.market === '海外') 
    };
  };

  const fetchLivePrices = async (pf) => {
    const allItems = [...(pf.TW || []), ...(pf.US || [])].filter(item => item.id && item.bucket !== '現金');
    if (allItems.length === 0) return pf;
    
    const queryList = allItems.map(t => `[${t.market}] ${t.id} (${t.name})`).join(', ');

    const response = await fetchWithRetry('/api/gemini', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ 
          contents: [{ parts: [{ text: `你是一個即時金融數據查詢助手。請查詢以下標的最新真實的「單位股價」或「基金最新淨值」。\n\n查詢清單：${queryList}\n\n請務必使用 Google 搜尋工具獲取最新資訊。請嚴格回傳純 JSON 格式，鍵名(Key)必須是標的代號(id)，值(Value)為數字(不含幣別符號)。例如：{"0050": 195.5, "B26018": 9.85, "VOO": 510.2}` }] }], 
          tools: [{ google_search: {} }]
      })
    });
    const result = await response.json();
    const text = result.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error("股價查詢失敗：API 未回傳數據");
    
    const priceMap = JSON.parse(extractJSON(text) || "{}");
    const normalizedMap = {};
    Object.keys(priceMap).forEach(k => { normalizedMap[String(k).toUpperCase().trim()] = priceMap[k]; });

    const update = (list) => list.map(i => {
        const idKey = String(i.id).toUpperCase().trim();
        const newPrice = normalizedMap[idKey];
        return newPrice ? { ...i, marketPrice: parseMoney(newPrice) } : i;
    });
    return { TW: update(pf.TW), US: update(pf.US) };
  };

  const handleSyncPrices = async (isSilent = false) => {
    setIsSyncingPrices(true);
    try {
      const updatedPf = await fetchLivePrices(portfolio);
      setPortfolio(updatedPf);
      setLastUpdated(new Date());
      
      if (user && db) {
          await safeSetDoc(doc(db, 'artifacts', sanitizedAppId, 'users', user.uid, 'data', 'portfolio'), { portfolio: updatedPf, updatedAt: new Date().toISOString() }, { merge: true });
      }
      
      if(!isSilent) showToast("市價同步更新成功！", "success");
    } catch (err) {
      if(!isSilent) showToast(`同步失敗：${err.message}`, "error");
    } finally { 
      setIsSyncingPrices(false); 
    }
  };

  const startAnalysis = async () => {
    setAppState('processing');
    setErrorState(null);
    try {
      let pf = { TW: [], US: [] };
      if (!isNoAssetMode && uploadedFiles.length > 0) {
        const prompt = `請分析這張投資帳戶截圖。提取以下資訊：id(代號), name(名稱), value(總市值), cost(總成本), price(單位現價), currency(幣別, 請明確填寫 "TWD" 或 "USD")。\n回傳 JSON: { "assets": [{...}] }`;
        
        const parts = [{ text: prompt }];
        uploadedFiles.forEach(img => {
            const mimeMatch = img.match(/data:(.*?);base64/);
            const mimeType = mimeMatch ? mimeMatch[1] : "image/jpeg";
            parts.push({ inlineData: { mimeType: mimeType, data: img.split(',')[1] } });
        });

        const response = await fetchWithRetry('/api/gemini', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents: [{ parts }] })
        }, 2);

        const result = await response.json();
        const rawText = result.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!rawText) throw new Error("AI 無法擷取資訊，請檢查 Vercel 後端連線。");
        
        const rawJson = extractJSON(rawText);
        if (!rawJson) throw new Error("AI 回傳格式無法解析，請重試。");
        
        const parsedData = JSON.parse(rawJson);
        const combinedAssets = parsedData.assets || [ ...(parsedData.TW || []), ...(parsedData.US || []) ];
        
        pf = enforcePolicy(combinedAssets);
        
        const currentSells = [...pf.TW, ...pf.US].filter(i => i.status?.includes('出清'));
        const currentInvestments = [...pf.TW, ...pf.US].some(i => i.bucket !== '現金');
        if (currentInvestments && currentSells.length === 0) {
            setCurrentMonthIndex(prev => Math.max(prev, 2));
            setViewingMonth(2);
        }
      }
      setPortfolio(pf);

      if (user && db) {
        await safeSetDoc(doc(db, 'artifacts', sanitizedAppId, 'users', user.uid, 'data', 'portfolio'), { portfolio: pf, updatedAt: new Date().toISOString() }, { merge: true });
      }

      setAppState('dashboard');
    } catch (e) { 
        setErrorState({ message: e.message });
        setAppState('onboarding'); 
    }
  };

  const liveTargetTotal = useMemo(() => (Number(profile.monthlyCash) * 12) / WITHDRAW_RATE_ANNUAL, [profile.monthlyCash]);
  
  const setupN = Math.max(1, (profile.retireAge - (new Date().getFullYear() - profile.birthYear)) * 12);
  const setupCompound = Math.pow(1 + EXPECTED_RETURN_ANNUAL / 12, setupN);
  const setupAnnuity = (setupCompound - 1) / (EXPECTED_RETURN_ANNUAL / 12);
  const setupPmt = Math.max(0, (liveTargetTotal - Number(profile.currentSavings) * setupCompound) / setupAnnuity);

  const stats = useMemo(() => {
    const allItems = [...portfolio.TW, ...portfolio.US];
    const getTotalInTWD = (items) => items.reduce((sum, item) => sum + (item.currency === 'USD' ? item.value * marketData.USD_TWD : item.value), 0);

    const pv = Number(profile.currentSavings) + getTotalInTWD(allItems);
    const n = Math.max(1, (profile.retireAge - (new Date().getFullYear() - profile.birthYear)) * 12);
    const r = EXPECTED_RETURN_ANNUAL / 12;
    const compoundFactor = Math.pow(1 + r, n);
    const annuityFactor = (compoundFactor - 1) / r;
    const pmt = Math.max(0, (liveTargetTotal - pv * compoundFactor) / annuityFactor);

    const stocks = getTotalInTWD(allItems.filter(i => i.bucket === '股票'));
    const bonds = getTotalInTWD(allItems.filter(i => i.bucket === '債券'));
    const alts = getTotalInTWD(allItems.filter(i => i.bucket === '另類'));
    const totalCash = Number(profile.currentSavings);

    let bucketData = [{ name: '核心股票 (60%)', value: stocks }, { name: '避險公債 (30%)', value: bonds }, { name: '另類/現金 (10%)', value: alts + totalCash }];
    if (pv === 0) bucketData = [{ name: '目標股票 (60%)', value: 60 }, { name: '目標債券 (30%)', value: 30 }, { name: '目標另類 (10%)', value: 10 }];

    return { 
        targetTotal: liveTargetTotal, n, pv, 
        progress: liveTargetTotal > 0 ? (pv / liveTargetTotal) * 100 : 0, 
        pmt, bucketData, 
        breakdownText: `證券: NT$ ${formatInt(pv - totalCash)} | 存款: NT$ ${formatInt(totalCash)}`, 
        futureVal: formatInt(pv * compoundFactor) 
    };
  }, [portfolio, profile, marketData, liveTargetTotal]);

  const strategicPlan = useMemo(() => {
    const allItems = [...portfolio.TW, ...portfolio.US];
    const hasInvestments = allItems.some(i => i.bucket !== '現金');
    const sells = allItems.filter(i => i.status?.includes('出清'));
    let sellTWD = 0, sellUSD = 0;
    
    sells.forEach(i => {
        if (i.currency === 'USD') sellUSD += i.value;
        else sellTWD += i.value;
    });
    
    const sellTargetStr = formatCurrencyMix(sellTWD, sellUSD);

    const actionList = sells.map(s => {
        const valueInTWD = s.currency === 'USD' ? s.value * marketData.USD_TWD : s.value;
        return {
            ...s,
            amountDisplay: String(s.currency === 'USD' ? `USD $${formatInt(s.value)}` : `NT$ ${formatInt(s.value)}`),
            batchNote: String(valueInTWD > 100000 ? "建議分 3 批處置 (每月一次)" : "建議一次性出清 (效率優先)")
        };
    });

    const getTotalInTWD = (items) => items.reduce((sum, item) => sum + (item.currency === 'USD' ? item.value * marketData.USD_TWD : item.value), 0);
    const totalCapital = Number(profile.currentSavings) + getTotalInTWD(allItems);

    const keptStocks = getTotalInTWD(allItems.filter(i => i.bucket === '股票' && i.status === '核心續抱'));
    const keptBonds = getTotalInTWD(allItems.filter(i => i.bucket === '債券' && i.status === '核心續抱'));
    const keptAlts = getTotalInTWD(allItems.filter(i => i.bucket === '另類' && i.status === '核心續抱'));
    const currentCash = Number(profile.currentSavings);

    const targetStocks = totalCapital * 0.6;
    const targetBonds = totalCapital * 0.3;
    const targetAlts = totalCapital * 0.1;

    const rebalanceTargets = {
        stocks: Math.max(0, targetStocks - keptStocks),
        bonds: Math.max(0, targetBonds - keptBonds),
        alts: Math.max(0, targetAlts - (keptAlts + currentCash))
    };

    let dynamicDesc = "";
    if (hasInvestments) {
        if (sells.length > 0) {
            dynamicDesc = `⚠️ 系統偵測到您的投資組合中有 ${sells.length} 檔偏離「核心原則」的資產。\n\n👉 執行建議：請依據下方任務清單，分批將標的轉換為 VOO / 0050 / TLT 等核心資產，重新打造 6:3:1 鋼鐵地基。`;
        } else {
            dynamicDesc = "✅ 您的資產配置非常完美！目前所有持股皆符合「大盤指數化」與「避險純度」原則。請繼續保持定期定額。";
        }
    } else {
        dynamicDesc = "💡 您目前處於「零庫存開局」狀態，這是建立完美配置的最佳時機。請依據系統建議的 6:3:1 黃金比例開始存股計畫。";
    }

    if (viewingMonth === 1) return { 
        title: String(hasInvestments ? (sells.length > 0 ? "資產結構手術報告" : "資產健康度極佳") : "核心地基建立計畫"), 
        summary: { desc: String(dynamicDesc) }, 
        actionList, isSurgery: hasInvestments && sells.length > 0, reinvestAmount: String(sellTargetStr), rebalanceTargets 
    };

    const dcaTargets = { total: stats.pmt, stocks: stats.pmt * 0.6, bonds: stats.pmt * 0.3, alts: stats.pmt * 0.1 };

    return { 
        title: `第 ${viewingMonth} 個月：紀律增資期`, 
        summary: { desc: `請將本月建議投入資金 (NT$ ${formatInt(stats.pmt)})，依照 6:3:1 比例買入核心資產。` }, 
        actionList: [], isDca: true, dcaTargets
    };
  }, [portfolio, viewingMonth, marketData.USD_TWD, stats.pmt]);

  // 🔥 啟動機制：檢查連線與下載存檔
  useEffect(() => {
    if (!auth || !db) {
       setAppState('setup');
       return;
    }

    const unsubscribe = onAuthStateChanged(auth, async (u) => {
      if (u) {
        setUser(u);
        try {
            const snap = await getDoc(doc(db, 'artifacts', sanitizedAppId, 'users', u.uid, 'data', 'portfolio'));
            if (snap.exists()) {
                const d = snap.data();
                setPortfolio(d.portfolio || { TW: [], US: [] });
                setAppState('dashboard');
            } else { 
                setAppState('setup'); 
            }
        } catch (error) {
            console.error("Firestore 讀取錯誤:", error);
            setAppState('setup');
        }
      } else {
         try {
             if (typeof __initial_auth_token !== 'undefined' && __initial_auth_token) {
                 await signInWithCustomToken(auth, __initial_auth_token);
             } else {
                 await signInAnonymously(auth);
             }
         } catch (err) {
             console.error("Firebase 登入失敗:", err);
             setAppState('setup');
         }
      }
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (appState === 'dashboard' && chartRef.current) {
        if (chartInstance.current) chartInstance.current.destroy();
        const ctx = chartRef.current.getContext('2d');
        chartInstance.current = new Chart(ctx, {
            type: 'doughnut',
            data: {
                labels: stats.bucketData.map(d => String(d.name)),
                datasets: [{ data: stats.bucketData.map(d => d.value), backgroundColor: COLORS, borderWidth: 0, hoverOffset: 25 }]
            },
            options: { responsive: true, maintainAspectRatio: false }
        });
    }
  }, [appState, stats.bucketData]);

  if (appState === 'loading') return <div className="min-h-screen bg-slate-900 flex items-center justify-center text-white font-black animate-pulse">系統校準中...</div>;

  if (appState === 'setup') return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6 text-left font-sans text-left">
      <div className="max-w-4xl w-full bg-white rounded-[3.5rem] shadow-xl p-14 space-y-12 animate-in slide-in-from-bottom duration-500">
        <h2 className="text-4xl font-black text-slate-900 text-left">Step 01: 設定退休月領計劃</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-12 text-left">
           <div className="space-y-8">
              <h3 className="text-xs font-black text-blue-600 uppercase tracking-widest border-b pb-3">目標設定</h3>
              <div className="space-y-2 text-left"><label className="text-[10px] font-black text-slate-400">出生年份</label><input type="number" value={profile.birthYear} onChange={(e)=>setProfile({...profile, birthYear: Number(e.target.value)})} className="w-full p-4 bg-slate-50 rounded-2xl font-black text-xl outline-none focus:ring-2 focus:ring-blue-500"/></div>
              <div className="space-y-2 text-left"><label className="text-[10px] font-black text-slate-400">退休年齡</label><input type="number" value={profile.retireAge} onChange={(e)=>setProfile({...profile, retireAge: Number(e.target.value)})} className="w-full p-4 bg-slate-50 rounded-2xl font-black text-xl outline-none focus:ring-2 focus:ring-blue-500"/></div>
              <div className="space-y-2 text-left"><label className="text-[10px] font-black text-slate-400">期望退休後月領金額</label><input type="number" value={profile.monthlyCash} onChange={(e)=>setProfile({...profile, monthlyCash: Number(e.target.value)})} className="w-full p-4 bg-slate-50 rounded-2xl font-black text-xl outline-none focus:ring-2 focus:ring-blue-500"/></div>
           </div>
           <div className="space-y-8">
              <h3 className="text-xs font-black text-emerald-600 uppercase tracking-widest border-b pb-3">試算結果</h3>
              <div className="space-y-2 text-left"><label className="text-[10px] font-black text-slate-400">當前已備儲蓄</label><input type="number" value={profile.currentSavings} onChange={(e)=>setProfile({...profile, currentSavings: Number(e.target.value)})} className="w-full p-4 bg-emerald-50 rounded-2xl font-black text-xl outline-none focus:ring-2 focus:ring-emerald-500"/></div>
              <div className="p-8 bg-slate-900 rounded-[2.5rem] text-white shadow-2xl text-left space-y-4">
                <div>
                    <p className="text-[10px] font-black text-slate-400 uppercase mb-1">目標總額 (依 4% 法則計算)</p>
                    <p className="text-3xl font-black tracking-tighter">NT$ {formatInt(liveTargetTotal)}</p>
                </div>
                <div className="pt-4 border-t border-slate-700">
                    <p className="text-[10px] font-black text-blue-400 uppercase mb-1 flex justify-between"><span>為達成目標，每月建議投入</span> <span>還剩 {setupN} 個月</span></p>
                    <p className="text-2xl font-black tracking-tighter text-blue-400">NT$ {formatInt(setupPmt)}</p>
                </div>
              </div>
           </div>
        </div>
        <button onClick={() => setAppState('onboarding')} className="w-full py-6 bg-blue-600 text-white font-black rounded-2xl shadow-xl flex items-center justify-center gap-4 text-xl hover:bg-blue-700 transition-all text-left">下一步：上傳資產 <ChevronRight/></button>
      </div>
    </div>
  );

  if (appState === 'onboarding') return (
    <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6 text-center space-y-12">
      <header className="space-y-4">
        <div className="inline-flex px-4 py-1.5 bg-blue-100 text-blue-600 rounded-full text-[10px] font-black uppercase tracking-widest">Step 02: 視覺辨識</div>
        <h2 className="text-4xl font-black text-slate-900 text-center">現有投資帳戶明細上傳</h2>
      </header>

      {errorState && (
        <div className="max-w-xl w-full bg-red-50 border-2 border-red-200 rounded-3xl p-6 text-left animate-in slide-in-from-top-4">
          <div className="flex items-start gap-4 text-left">
            <AlertTriangle className="text-red-600 mt-1" />
            <div className="text-left">
              <h3 className="font-black text-red-800">系統提示</h3>
              <p className="text-sm text-red-700 mt-1">{String(errorState.message)}</p>
              <div className="mt-4 flex gap-3 text-left">
                  <button onClick={() => startAnalysis()} className="px-4 py-2 bg-red-600 text-white rounded-xl text-xs font-bold shadow-lg">重新嘗試</button>
                  <button onClick={() => setAppState('dashboard')} className="px-4 py-2 bg-slate-200 text-slate-700 rounded-xl text-xs font-bold hover:bg-slate-300">略過並進入儀表板</button>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-8 w-full max-w-4xl text-left">
        <label className={`p-10 rounded-[2.5rem] border-4 border-dashed cursor-pointer transition-all ${uploadedFiles.length > 0 ? 'bg-emerald-50 border-emerald-300' : 'bg-white hover:border-blue-400'} text-left`}>
          <input type="file" multiple className="hidden" onChange={handleFileChange} />
          <div className="text-center text-left">
            {uploadedFiles.length > 0 ? <CheckCircle size={48} className="text-emerald-500 mx-auto" /> : <Upload size={48} className="text-slate-300 mx-auto" />}
            <h3 className="font-black text-slate-700 mt-4 text-center">{uploadedFiles.length > 0 ? `已選取 ${uploadedFiles.length} 張圖` : "點擊上傳截圖"}</h3>
          </div>
        </label>
        <div className="flex flex-col justify-center gap-6 text-left">
           <button onClick={() => setIsNoAssetMode(!isNoAssetMode)} className={`flex items-center gap-3 px-8 py-6 rounded-2xl border-2 transition-all font-black ${isNoAssetMode ? 'bg-slate-900 border-slate-900 text-white shadow-xl' : 'bg-white border-slate-200 text-slate-500'} text-left`}>
              <div className={`w-5 h-5 rounded border-2 flex items-center justify-center ${isNoAssetMode ? 'bg-blue-500 border-blue-500' : 'bg-white'}`}>{isNoAssetMode && <Check size={12} className="text-white"/>}</div>
              由存款開局 (目前無投資)
           </button>
           <button onClick={() => startAnalysis()} disabled={!isNoAssetMode && uploadedFiles.length === 0} className={`w-full py-6 font-black rounded-2xl shadow-xl flex items-center justify-center gap-4 transition-all ${(!isNoAssetMode && uploadedFiles.length === 0) ? 'bg-slate-200 text-slate-400' : 'bg-blue-600 text-white hover:bg-blue-700'} text-left`}>
             <Cpu size={24} /> 啟動 AI 核心分析
           </button>
        </div>
      </div>
    </div>
  );

  if (appState === 'processing') return (
    <div className="min-h-screen bg-[#0F172A] flex flex-col items-center justify-center p-6 text-white text-center font-sans text-left">
      <Loader2 className="w-16 h-16 animate-spin text-blue-500 mb-6" />
      <h2 className="text-3xl font-black mb-12 italic tracking-tighter text-center">AI 核心精算中...</h2>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F8FAFC] font-sans text-left text-left">
      
      {toast && (
        <div className={`fixed top-6 left-1/2 -translate-x-1/2 z-[100] px-6 py-3 rounded-full shadow-2xl font-black text-sm flex items-center gap-3 animate-in slide-in-from-top-4 ${toast.type === 'error' ? 'bg-red-600 text-white' : 'bg-emerald-500 text-white'}`}>
            {toast.type === 'error' ? <AlertTriangle size={18} /> : <CheckCircle size={18} />}
            {toast.msg}
        </div>
      )}

      <aside className={`${isSidebarOpen ? 'w-72' : 'w-20'} bg-[#0F172A] text-white flex flex-col transition-all duration-300 sticky top-0 h-screen z-50 shadow-2xl text-left`}>
         <div className="p-6 flex items-center justify-between border-b border-white/5 text-left text-left">
            <span className={`font-black text-lg ${!isSidebarOpen && 'hidden'}`}>退休顧問</span>
            <button onClick={() => setIsSidebarOpen(!isSidebarOpen)}><Menu size={20} /></button>
         </div>
         <nav className="flex-1 p-4 space-y-2 text-left">
            <button onClick={() => setAppState('dashboard')} className="w-full flex items-center gap-4 px-4 py-3.5 rounded-2xl bg-blue-600 shadow-xl text-left"><LayoutDashboard size={22} />{isSidebarOpen && <span className="font-bold text-sm text-left">儀表板</span>}</button>
            <button onClick={() => { setAppState('setup'); setUploadedFiles([]); setErrorState(null); }} className="w-full flex items-center gap-4 px-4 py-3.5 rounded-2xl text-slate-400 hover:bg-white/5 text-left text-left"><Target size={22} />{isSidebarOpen && <span className="font-bold text-sm text-left">重新設定目標</span>}</button>
         </nav>
      </aside>

      <main className="flex-1 p-6 md:p-10 overflow-y-auto text-left text-left">
        <div className="max-w-7xl mx-auto space-y-10 animate-in fade-in duration-700 text-left">
          
          <header className="flex flex-col md:flex-row md:items-center justify-between gap-6 text-left">
            <div className="space-y-1 text-left">
              <h2 className="text-3xl font-black text-slate-900 tracking-tight text-left">退休存股實戰導航</h2>
              <div className="flex items-center gap-4 mt-2 text-left">
                 <div className="flex items-center bg-white p-1 rounded-xl border border-slate-200 shadow-sm text-left">
                    <button onClick={()=>setViewingMonth(Math.max(1, viewingMonth-1))} disabled={viewingMonth<=1} className="p-2 hover:bg-slate-100 rounded-lg disabled:opacity-30 text-left"><ChevronLeft size={16}/></button>
                    <span className="px-4 font-black text-slate-700 text-left">第 {String(viewingMonth)} 個月</span>
                    <button onClick={()=>setViewingMonth(Math.min(currentMonthIndex, viewingMonth+1))} disabled={viewingMonth>=currentMonthIndex} className="p-2 hover:bg-slate-100 rounded-lg disabled:opacity-30 text-left"><ChevronRight size={16}/></button>
                 </div>
              </div>
            </div>
            <div className="bg-blue-600 px-8 py-4 rounded-2xl text-white shadow-xl shadow-blue-500/20 text-right text-right">
              <p className="text-[10px] font-black text-blue-200 uppercase tracking-widest mb-1 text-right">建議月補金額</p>
              <p className="text-3xl font-black font-mono text-right">NT$ {formatInt(stats.pmt)}</p>
            </div>
          </header>

          <section className="bg-white rounded-[3rem] p-12 shadow-sm border border-slate-100 relative overflow-hidden text-left text-left text-left">
             <div className="grid grid-cols-1 lg:grid-cols-4 gap-12 items-center text-left">
                <div className="lg:col-span-4 space-y-8 text-left">
                   <h3 className="text-sm font-black text-slate-400 uppercase tracking-widest text-left">累積進度 (目標 NT$ {formatInt(stats.targetTotal)})</h3>
                   <div className="flex items-baseline gap-6 text-left"><span className="text-8xl font-black text-slate-900 tracking-tighter text-left">{String((stats.progress || 0).toFixed(1))}%</span></div>
                   <div className="w-full bg-slate-100 h-6 rounded-full overflow-hidden p-1 shadow-inner text-left"><div className="bg-blue-600 h-full rounded-full transition-all duration-1000 text-left" style={{ width: `${stats.progress}%` }}></div></div>
                </div>
             </div>
          </section>

          <section className="bg-slate-900 rounded-[3rem] p-12 text-white shadow-2xl relative overflow-hidden text-left text-left">
             <div className="relative z-10 space-y-10 text-left">
                <div className="flex items-center gap-6 text-left">
                   <div className="bg-blue-600 p-4 rounded-xl text-center text-left"><ShieldAlert size={32}/></div>
                   <div className="text-left"><h3 className="text-xs font-black text-blue-400 uppercase tracking-widest text-left">核心戰略診斷</h3><p className="text-3xl font-black text-left">{String(strategicPlan.title)}</p></div>
                </div>
                <div className="bg-white/10 p-8 rounded-3xl border border-white/10 text-lg font-bold leading-relaxed text-left whitespace-pre-wrap">
                    {String(strategicPlan.summary?.desc || '')}
                </div>
             </div>
          </section>

          <section className="bg-white rounded-[3rem] p-12 shadow-sm border border-slate-100 text-left text-left text-left">
             <h2 className="text-2xl font-black text-slate-900 flex items-center gap-4 mb-12 text-left text-left"><ListChecks className="text-emerald-500" size={36} /> 任務項目</h2>
             <div className="grid grid-cols-1 gap-4 mb-12 text-left">
                {strategicPlan.actionList.map((i,idx)=>(
                   <div key={`sell-${idx}`} onClick={()=>handleToggleTask(`sell-${idx}`)} className="group relative p-8 rounded-[2.5rem] border-2 border-slate-100 hover:border-blue-400 hover:shadow-lg transition-all text-left cursor-pointer">
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center text-left">
                         <div className="md:col-span-4 flex items-center gap-4 text-left text-left">
                            <div className={`w-10 h-10 rounded-xl border-2 flex items-center justify-center shrink-0 text-left ${tasksChecked[`sell-${idx}`] ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-slate-200'}`}>
                               {tasksChecked[`sell-${idx}`] && <Check size={20} className="text-white"/>}
                            </div>
                            <div className="text-left text-left text-left">
                               <p className={`font-black text-xl text-slate-800 text-left ${tasksChecked[`sell-${idx}`] ? 'line-through opacity-40' : ''}`}>賣出 [{String(i.id)}] {String(i.name)}</p>
                               <p className="text-xs text-slate-500 mt-1 font-bold bg-slate-100 px-2 py-0.5 rounded inline-block italic uppercase text-left">{String(i.batchNote)}</p>
                            </div>
                         </div>
                         <div className="md:col-span-4 flex justify-center text-sm font-bold text-slate-500 gap-2 items-center text-center text-left">
                            轉入 <ArrowRight size={16} className="text-blue-400 text-left"/> <span className="bg-blue-50 text-blue-600 px-3 py-1 rounded font-black tracking-widest text-left">{String(i.target)}</span>
                         </div>
                         <div className="md:col-span-4 text-right text-right">
                            <p className="text-3xl font-mono font-black text-right text-slate-900 text-right">{String(i.amountDisplay)}</p>
                         </div>
                      </div>
                   </div>
                ))}
             </div>
          </section>

          <section className="bg-white rounded-[3.5rem] shadow-sm border border-slate-100 overflow-hidden text-left text-left text-left">
            <div className="px-12 py-12 bg-slate-50/50 border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-8 text-left text-left">
               <h2 className="text-2xl font-black text-slate-900 flex items-center gap-4 text-left text-left"><Wallet size={36} className="text-slate-400"/> 持股數據監控表</h2>
               <div className="flex items-center gap-3 text-left">
                  <button onClick={handleSyncPrices} className="flex items-center gap-2 px-8 py-3 bg-emerald-50 text-emerald-600 rounded-2xl font-bold border border-emerald-200 hover:bg-emerald-100 text-left text-left">
                    {isSyncingPrices ? <Loader2 size={16} className="animate-spin"/> : <RefreshCw size={16}/>} 同步市價
                  </button>
                  <div className="flex bg-white p-1 rounded-2xl border border-slate-200 shadow-inner text-left text-left">
                    <button onClick={() => setActiveTab('TW')} className={`px-10 py-3 rounded-xl text-sm font-black transition-all ${activeTab === 'TW' ? 'bg-slate-900 text-white shadow-xl' : 'text-slate-400'} text-left`}>國內標的</button>
                    <button onClick={() => setActiveTab('US')} className={`px-10 py-3 rounded-xl text-sm font-black transition-all ${activeTab === 'US' ? 'bg-slate-900 text-white shadow-xl' : 'text-slate-400'} text-left`}>全球標的</button>
                  </div>
               </div>
            </div>
            <div className="overflow-x-auto text-left text-left">
               <table className="w-full text-left">
                  <thead>
                    <tr className="bg-white border-b border-slate-100 text-[10px] font-black text-slate-400 uppercase tracking-widest text-left font-mono">
                      <th className="px-12 py-8 text-left text-left">標的</th>
                      <th className="px-6 py-8 text-right">市值</th>
                      <th className="px-6 py-8 text-right text-emerald-600">現價</th>
                      <th className="px-6 py-8 text-center text-blue-600">佔比</th>
                      <th className="px-12 py-8 text-right">診斷</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50 text-left">
                    {portfolio[activeTab]?.map((item, idx) => (
                      <tr key={idx} className="hover:bg-blue-50/20 transition-colors text-left text-left">
                         <td className="px-12 py-8 text-left"><div className="font-black text-slate-900 text-left">{String(item.id)}</div><div className="text-xs text-slate-400 text-left">{String(item.name)}</div></td>
                         <td className="px-6 py-8 text-right font-mono font-bold text-right">{item.currency === 'USD' ? 'USD ' : 'NT$ '}{formatInt(item.value)}</td>
                         <td className="px-6 py-8 text-right font-mono font-bold text-emerald-600 text-right">{formatPrice(item.marketPrice)}</td>
                         <td className="px-6 py-8 text-center font-mono font-bold text-blue-600 text-center">{(stats.pv > 0 ? ((item.currency === 'USD' ? item.value * marketData.USD_TWD : item.value) / stats.pv) * 100 : 0).toFixed(1)}%</td>
                         <td className="px-12 py-8 text-right text-right">
                            <span className={`px-3 py-1 rounded-full text-[10px] font-black uppercase text-right ${item.status === '核心續抱' ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700'}`}>{String(item.status)}</span>
                         </td>
                      </tr>
                    ))}
                  </tbody>
               </table>
            </div>
          </section>

          <section className="grid grid-cols-1 lg:grid-cols-2 gap-12 text-left text-left text-left">
             <div className="bg-white rounded-[4rem] p-14 shadow-sm border border-slate-100 flex flex-col items-center text-left text-left">
                <h2 className="text-2xl font-black text-slate-900 mb-14 w-full text-left text-left">資產分佈</h2>
                <div className="h-[28rem] w-full text-left text-left"><canvas ref={chartRef}></canvas></div>
             </div>
             <div className="bg-white rounded-[3.5rem] p-12 border border-slate-100 text-left">
                <h2 className="text-2xl font-black text-slate-900 mb-10 flex items-center gap-4 text-left"><Newspaper className="text-blue-600"/> 總經風險分析 <span className="text-[10px] text-slate-400 bg-slate-100 px-3 py-1 rounded-full ml-2 font-bold tracking-widest">最後更新: {lastUpdated ? lastUpdated.toLocaleTimeString() : '-'}</span></h2>
                <div className="space-y-8 text-left text-left">
                   {marketRisks.map((x,i)=>(
                      <div key={i} className="bg-slate-50 p-6 rounded-2xl text-left">
                         <div className="flex justify-between font-bold text-slate-700 text-left mb-2"><span>{String(x.t)}</span><span className="text-blue-600 text-left shrink-0 ml-4">Level {String(x.l)}</span></div>
                         <div className="flex gap-1 mb-4 text-left">{[1,2,3,4,5].map(v=><div key={v} className={`h-2.5 flex-1 rounded-full text-left ${v<=x.l?'bg-blue-500':'bg-slate-200'}`}/>)}</div>
                         <div className="text-xs text-slate-600 font-medium leading-relaxed text-left whitespace-pre-wrap">{String(x.desc)}</div>
                      </div>
                   ))}
                </div>
             </div>
          </section>

        </div>
      </main>
    </div>
  );
};

export default App;