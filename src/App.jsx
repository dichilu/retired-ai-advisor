import React, { useState, useEffect, useMemo, useRef } from 'react';
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, onAuthStateChanged, signInWithCustomToken } from 'firebase/auth';
import { getFirestore, doc, setDoc, getDoc } from 'firebase/firestore';
import { Chart, registerables } from 'chart.js';

import { 
  LayoutDashboard, ShieldAlert, 
  CheckCircle, Upload, ChevronRight, ChevronLeft, TrendingUp, Globe, Wallet, 
  AlertTriangle, Info, Bell, Menu, FileText, Cpu, Loader2, 
  Target, Activity, LogOut, Calculator, Camera, Clock, Check, ListChecks, Key, Trash2, Database, RefreshCw, ArrowRight, Coins, Radio, Zap, XCircle, Newspaper, BookOpen, HelpCircle, Eye, Lock
} from 'lucide-react';

Chart.register(...registerables);

/**
 * --- 退休投資免操心顧問 v19.7.0-PROD-MERGED ---
 * [終極融合版] 結合 v19.6.1 的 Vercel 後端安全架構 與 v19.2.12 的精緻再平衡 UI。
 * 1. [SECURITY] 徹底移除 BYOK (自帶金鑰) 邏輯與 UI，100% 依賴 Vercel 後端環境變數。
 * 2. [API ROUTING FIX] 修復「同步市價」、「總經風險」等功能，將所有對外請求統一路由至 /api/gemini。
 * 3. [DATABASE] 保留 sanitizedAppId 解決 Firestore 路徑奇數 (7 segments) 錯誤。
 * 4. [LOGIC] 完整保留動態再平衡 (6:3:1)、月份推進機制與任務清單 UI。
 */

const VERSION = "19.7.0-PROD-MERGED";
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
  const [appState, setAppState] = useState('login'); 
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
  const isSyncLockedRef = useRef(false);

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

        let status = '核心續抱', reason = '符合核心資產標準。', target = '-'; 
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

  // 🔥 [API ROUTING FIX] 強制將請求送往 Vercel 後端 /api/gemini
  const fetchLivePrices = async (pf) => {
    const allItems = [...(pf.TW || []), ...(pf.US || [])].filter(item => item.id && item.bucket !== '現金');
    if (allItems.length === 0) return pf;
    
    const queryList = allItems.map(t => `[${t.market}] ${t.id} (${t.name})`).join(', ');

    const response = await fetchWithRetry('/api/gemini', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ 
          contents: [{ parts: [{ text: `你是一個即時金融數據查詢助手。請查詢以下標的最新真實的「單位股價」或「基金最新淨值」。\n\n查詢清單：${queryList}\n\n請務必使用 Google 搜尋工具獲取最新資訊。請嚴格回傳純 JSON 格式，鍵名(Key)必須是標的代號(id)，值(Value)為數字(不含幣別符號)，不要包含任何 Markdown 語記號或其他文字。例如：{"0050": 195.5, "B26018": 9.85, "VOO": 510.2}` }] }], 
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

  // 🔥 [API ROUTING FIX] 強制將請求送往 Vercel 後端 /api/gemini
  const fetchGlobalMarketData = async () => {
    const response = await fetchWithRetry('/api/gemini', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
            contents: [{ parts: [{ text: `查詢今天 (${new Date().toLocaleDateString()}) 的最新市場真實行情，請務必使用 Google 搜尋。請嚴格回傳純 JSON 格式，不要包含 Markdown 語記號或其他文字：{ "USD_TWD": 數字, "BTC_USD": 數字, "TAIEX": 數字, "SP500": 數字 }。` }] }], 
            tools: [{ google_search: {} }]
        })
    });
    const result = await response.json();
    const text = result.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error("行情查詢失敗：API 未回傳數據");
    const jsonStr = extractJSON(text);
    return jsonStr ? { ...INITIAL_MARKET_DATA, ...JSON.parse(jsonStr) } : INITIAL_MARKET_DATA;
  };

  // 🔥 [API ROUTING FIX] 強制將請求送往 Vercel 後端 /api/gemini
  const fetchMarketRisks = async () => {
    const response = await fetchWithRetry('/api/gemini', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
            contents: [{ parts: [{ text: `請使用 Google 搜尋今日 (${new Date().toLocaleDateString()}) 最新的全球財經新聞，分析當前市場真實發生的前三大具體風險事件。請嚴格回傳純 JSON 陣列格式，不要包含 Markdown 語記號或其他文字：[\n  { "t": "近期具體事件標題 (限15字)", "l": 嚴重等級(數字1-5), "desc": "詳細解析該事件對市場的具體影響，並務必給出『建議的應對行動』(如：維持大盤配置、增持公債避險等)。字數約 60~80 字。" }\n]` }] }], 
            tools: [{ google_search: {} }]
        })
    });
    const result = await response.json();
    const text = result.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error("風險分析失敗：API 未回傳數據");
    const jsonStr = extractJSON(text);
    const parsed = JSON.parse(jsonStr);
    if (!Array.isArray(parsed)) throw new Error("風險分析回傳格式不正確"); 
    return parsed;
  };

  const handleSyncPrices = async (isSilent = false) => {
    setIsSyncingPrices(true);
    try {
      const updatedPf = await fetchLivePrices(portfolio);
      await new Promise(r => setTimeout(r, 2000)); 
      
      const risks = await fetchMarketRisks();
      await new Promise(r => setTimeout(r, 2000)); 
      
      const globalData = await fetchGlobalMarketData();
      
      setPortfolio(updatedPf);
      setMarketRisks(risks);
      setMarketData(globalData);
      setLastUpdated(new Date());
      
      if (user && db) {
          await safeSetDoc(doc(db, 'artifacts', sanitizedAppId, 'users', user.uid, 'data', 'portfolio'), { portfolio: updatedPf, marketRisks: risks, marketData: globalData, updatedAt: new Date().toISOString() }, { merge: true });
      }
      
      if(!isSilent) showToast("區塊 4, 6, 7 同步更新成功！", "success");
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
        const prompt = `請分析這張投資帳戶截圖。提取以下資訊：id(股票或基金代號), name(名稱), value(總市值), cost(總成本), price(單位現價), currency(幣別, 請明確填寫 "TWD" 或 "USD")。
請務必只回傳純 JSON 格式，不要包含任何 Markdown 標記 (如 \`\`\`json) 或其他說明文字。如果看不清楚成本或現價，可填 0。
範例格式：
{
  "assets": [
    {"id":"0050", "name":"元大台灣50", "value":100000, "cost":90000, "price":150, "currency":"TWD"},
    {"id":"B26018", "name":"先機環球動態債券基金L類累積(美元)", "value":889, "cost":800, "price":10, "currency":"TWD"},
    {"id":"VOO", "name":"Vanguard S&P 500", "value":3000, "cost":2800, "price":500, "currency":"USD"}
  ]
}`;
        
        const parts = [{ text: prompt }];
        uploadedFiles.forEach(img => {
            const mimeMatch = img.match(/data:(.*?);base64/);
            const mimeType = mimeMatch ? mimeMatch[1] : "image/jpeg";
            parts.push({
                inlineData: { mimeType: mimeType, data: img.split(',')[1] }
            });
        });

        // 🔥 [API ROUTING FIX] 強制將圖片分析請求送往 Vercel 後端 /api/gemini
        const response = await fetchWithRetry('/api/gemini', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents: [{ parts }] })
        }, 2);

        const result = await response.json();
        const rawText = result.candidates?.[0]?.content?.parts?.[0]?.text;
        
        if (!rawText) throw new Error("AI 無法從圖片中擷取資訊，可能被系統阻擋，請重新截圖。");
        
        const rawJson = extractJSON(rawText);
        if (!rawJson) throw new Error("AI 回傳的格式無法解析，請再點擊重試一次。");
        
        const parsedData = JSON.parse(rawJson);
        const combinedAssets = parsedData.assets || [ ...(parsedData.TW || []), ...(parsedData.US || []) ];
        
        if (!combinedAssets || combinedAssets.length === 0) throw new Error("無法辨識台美股分類結構。");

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
        setErrorState({ message: e.message || "系統分析發生異常，請稍後重試。" });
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

    return { targetTotal: liveTargetTotal, n, pv, progress: liveTargetTotal > 0 ? (pv / liveTargetTotal) * 100 : 0, pmt, bucketData, breakdownText: `證券: NT$ ${formatInt(pv - totalCash)} | 存款: NT$ ${formatInt(totalCash)}`, futureVal: formatInt(pv * compoundFactor) };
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
            const stockSells = sells.filter(i => i.bucket === '股票').map(i => `[${i.id}] ${i.name || ''}`.trim());
            const bondSells = sells.filter(i => i.bucket === '債券').map(i => `[${i.id}] ${i.name || ''}`.trim());
            const altSells = sells.filter(i => i.bucket === '另類' || i.bucket === '未知').map(i => `[${i.id}] ${i.name || ''}`.trim());

            let details = [];
            if (stockSells.length > 0) details.push(`❌ 【股票/基金部位調整清單】\n調整代號：${stockSells.join('、')}\n原因：屬於主動選股或策略型標的，長期容易產生集中度風險與管理費侵蝕。`);
            if (bondSells.length > 0) details.push(`❌ 【債券部位調整清單】\n調整代號：${bondSells.join('、')}\n原因：避險純度不足，在股災發生時無法為您的資產提供有效的防禦。`);
            if (altSells.length > 0) details.push(`❌ 【其他部位調整清單】\n調整代號：${altSells.join('、')}\n原因：違反長期投資之工具正確性（如包含高昂的期貨轉倉成本）。`);

            dynamicDesc = `⚠️ 系統偵測到您的投資組合中有 ${sells.length} 檔偏離「核心原則」的資產：\n\n${details.join('\n\n')}\n\n👉 執行建議：請依據下方任務清單，分批將上述標的轉換為 VOO / 0050 / TLT 等核心資產，重新為您的退休金打造堅不可摧的 6:3:1 鋼鐵地基。`;
        } else {
            dynamicDesc = "✅ 您的資產配置非常完美！目前所有持股皆符合「大盤指數化」與「避險純度」原則。請繼續保持定期定額的紀律，時間會為您帶來豐厚的回報。";
        }
    } else {
        dynamicDesc = "💡 您目前處於「零庫存開局」狀態，這是建立完美配置的最佳時機。請依據系統建議的 6:3:1 黃金比例（60% 市值型股票、30% 美國公債、10% 現金/另類），開始您的退休存股計畫。";
    }

    if (viewingMonth === 1) return { 
        title: String(hasInvestments ? (sells.length > 0 ? "資產結構手術報告" : "資產健康度極佳") : "核心地基建立計畫"), 
        summary: { desc: String(dynamicDesc) }, 
        actionList, isSurgery: hasInvestments && sells.length > 0, reinvestAmount: String(sellTargetStr), rebalanceTargets 
    };

    const dcaTargets = {
        total: stats.pmt,
        stocks: stats.pmt * 0.6,
        bonds: stats.pmt * 0.3,
        alts: stats.pmt * 0.1
    };

    return { 
        title: `第 ${viewingMonth} 個月：紀律增資期`, 
        summary: { desc: `資產配置監控中。請將本月建議投入的資金 (NT$ ${formatInt(stats.pmt)})，依照 6:3:1 黃金比例紀律買入核心資產。` }, 
        actionList: [],
        isDca: true,
        dcaTargets
    };
  }, [portfolio, viewingMonth, marketData.USD_TWD, stats.pmt]);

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
                datasets: [{
                    data: stats.bucketData.map(d => d.value),
                    backgroundColor: COLORS,
                    borderWidth: 0,
                    hoverOffset: 25
                }]
            },
            options: { responsive: true, maintainAspectRatio: false }
        });
    }
  }, [appState, stats.bucketData]);

  useEffect(() => {
    if (appState === 'dashboard' && !isSyncLockedRef.current) {
        const timer = setTimeout(() => { handleSyncPrices(true); }, 1000); 
        return () => clearTimeout(timer);
    }
  }, [appState]); 

  if (appState === 'loading') return <div className="min-h-screen bg-slate-900 flex items-center justify-center text-white font-black animate-pulse">系統校準中...</div>;

  if (appState === 'login') return (
    <div className="min-h-screen bg-[#0F172A] flex items-center justify-center p-6 text-center">
      <div className="max-w-md w-full bg-white rounded-[3rem] p-12 shadow-2xl space-y-8 animate-in zoom-in duration-500 text-center">
        <TrendingUp size={64} className="text-blue-600 mx-auto" />
        <h1 className="text-3xl font-black text-slate-900">退休存股AI顧問</h1>
        <button onClick={() => setAppState('setup')} className="w-full py-5 bg-slate-900 text-white rounded-2xl font-black">立即開始</button>
      </div>
    </div>
  );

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
                  <button onClick={() => setAppState('dashboard')} className="px-4 py-2 bg-slate-200 text-slate-700 rounded-xl text-xs font-bold hover:bg-slate-300">略過並手動設定</button>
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
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 max-w-4xl w-full text-left">
         <div className="bg-white/5 p-8 rounded-3xl border border-white/10 text-left"><h3 className="text-emerald-400 font-black text-sm uppercase mb-3 tracking-widest">RULE 01: 指數化投資 (PASSIVE)</h3><p className="text-slate-300 text-xs leading-relaxed text-left">排除主動選股與策略標的。系統將資金強制導引至核心市值型 ETF。</p></div>
         <div className="bg-white/5 p-8 rounded-3xl border border-white/10 text-left"><h3 className="text-blue-400 font-black text-sm uppercase mb-3 tracking-widest">RULE 02: 避險純度 (PURITY)</h3><p className="text-slate-300 text-xs leading-relaxed text-left text-left">排除非公債衍生品。確保資產在股災中具備 100% 避險抗壓能力。</p></div>
         <div className="bg-white/5 p-8 rounded-3xl border border-white/10 text-left"><h3 className="text-amber-400 font-black text-sm uppercase mb-3 tracking-widest">RULE 03: 集中度風險 (RISK)</h3><p className="text-slate-300 text-xs leading-relaxed text-left">除波克夏外不持有個股。單一標的面臨非系統性風險，應予出清轉向指數。</p></div>
         <div className="bg-white/5 p-8 rounded-3xl border border-white/10 text-left"><h3 className="text-purple-400 font-black text-sm uppercase mb-3 tracking-widest">RULE 04: 工具正確性 (COST)</h3><p className="text-slate-300 text-xs leading-relaxed text-left">嚴格剔除期貨轉倉成本侵蝕。長期持有僅限低成本現貨核心標的。</p></div>
      </div>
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
            <span className={`font-black text-lg ${!isSidebarOpen && 'hidden'}`}>退休投資免操心顧問</span>
            <button onClick={() => setIsSidebarOpen(!isSidebarOpen)}><Menu size={20} /></button>
         </div>
         <nav className="flex-1 p-4 space-y-2 text-left">
            <button onClick={() => setAppState('dashboard')} className="w-full flex items-center gap-4 px-4 py-3.5 rounded-2xl bg-blue-600 shadow-xl text-left"><LayoutDashboard size={22} />{isSidebarOpen && <span className="font-bold text-sm text-left">顧問儀表板</span>}</button>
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
                   <h3 className="text-sm font-black text-slate-400 uppercase tracking-widest text-left">退休金累積進度 (目標 NT$ {formatInt(stats.targetTotal)})</h3>
                   <div className="flex items-baseline gap-6 text-left"><span className="text-8xl font-black text-slate-900 tracking-tighter text-left">{String((stats.progress || 0).toFixed(1))}%</span></div>
                   <div className="w-full bg-slate-100 h-6 rounded-full overflow-hidden p-1 shadow-inner text-left"><div className="bg-blue-600 h-full rounded-full transition-all duration-1000 text-left" style={{ width: `${stats.progress}%` }}></div></div>
                </div>
                <div className="lg:col-span-4 grid grid-cols-2 md:grid-cols-4 gap-y-8 gap-x-4 text-left">
                   <div className="space-y-1 text-left"><p className="text-[10px] font-black text-slate-400 uppercase tracking-widest text-left">退休倒數</p><p className="text-2xl font-black text-slate-700 text-left">{String(stats.n)} 個月</p></div>
                   <div className="space-y-1 group relative cursor-help text-left">
                      <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1 text-left">當前總資產 <HelpCircle size={12}/></p>
                      <p className="text-2xl font-black text-slate-900 text-left">NT$ {formatInt(stats.pv)}</p>
                      <div className="absolute bottom-full left-0 bg-slate-800 text-white text-[10px] p-3 rounded-xl opacity-0 group-hover:opacity-100 transition-opacity w-max z-10 pointer-events-none shadow-xl text-left">
                         <p className="font-bold border-b border-white/20 mb-1 pb-1 text-left">數據解析：</p>
                         <p className="text-left">{String(stats.breakdownText)}</p>
                         <p className="text-emerald-300 mt-1 pt-1 border-t border-white/20 text-left">未來終值: NT$ {String(stats.futureVal)}</p>
                      </div>
                   </div>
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
             <h2 className="text-2xl font-black text-slate-900 flex items-center gap-4 mb-12 text-left text-left"><ListChecks className="text-emerald-500" size={36} /> 區塊 3: 任務項目</h2>
             <div className="grid grid-cols-1 gap-4 mb-12 text-left">
                {strategicPlan.actionList.map((i,idx)=>(
                   <div key={`sell-${idx}`} onClick={()=>handleToggleTask(`sell-${idx}`)} className="group relative p-8 rounded-[2.5rem] border-2 border-slate-100 hover:border-blue-400 hover:shadow-lg transition-all text-left cursor-pointer">
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center text-left">
                         <div className="md:col-span-4 flex items-center gap-4 text-left text-left">
                            <div className={`w-10 h-10 rounded-xl border-2 flex items-center justify-center shrink-0 text-left ${tasksChecked[`sell-${idx}`] ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-slate-200'}`}>
                               {tasksChecked[`sell-${idx}`] && <Check size={20} className="text-white"/>}
                            </div>
                            <div className="text-left text-left text-left">
                               <p className={`font-black text-xl text-slate-800 text-left ${tasksChecked[`sell-${idx}`] && 'line-through opacity-40'}`}>賣出 [{String(i.id)}] {String(i.name)}</p>
                               <p className="text-xs text-slate-500 mt-1 font-bold bg-slate-100 px-2 py-0.5 rounded inline-block italic uppercase text-left">{String(i.batchNote)}</p>
                            </div>
                         </div>
                         <div className="md:col-span-4 flex justify-center text-sm font-bold text-slate-500 gap-2 items-center text-center text-left">
                            原部位 <ArrowRight size={16} className="text-blue-400 text-left"/> <span className="bg-blue-50 text-blue-600 px-3 py-1 rounded font-black tracking-widest text-left">{String(i.target)}</span>
                         </div>
                         <div className="md:col-span-4 text-right text-right">
                            <p className="text-xs text-red-500 mb-1 font-bold text-right">{String(i.reason)}</p>
                            <p className="text-3xl font-mono font-black text-right text-slate-900 text-right">{String(i.amountDisplay)}</p>
                         </div>
                      </div>
                   </div>
                ))}
                {viewingMonth === 1 && strategicPlan.isSurgery && (
                   <div onClick={()=>handleToggleTask('foundation')} className="p-8 rounded-[2.5rem] border-2 border-emerald-100 bg-emerald-50/20 cursor-pointer hover:shadow-md transition-all text-left">
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start text-left">
                         <div className="md:col-span-5 flex items-center gap-4 text-left">
                            <div className={`w-12 h-12 rounded-2xl border-2 flex items-center justify-center shrink-0 text-left ${tasksChecked['foundation'] ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-emerald-200'}`}>
                               {tasksChecked['foundation'] && <Check size={24} className="text-white"/>}
                            </div>
                            <div className="text-left">
                               <p className={`font-black text-2xl text-emerald-900 text-left ${tasksChecked['foundation'] && 'line-through opacity-40'}`}>核心重組配置</p>
                               <p className="text-xs text-emerald-600 font-bold mt-1 tracking-widest uppercase">依 6:3:1 比例精準分配資金缺口</p>
                            </div>
                         </div>
                         <div className="md:col-span-7 flex flex-col gap-3">
                             <div className="flex justify-between items-center bg-white/60 p-3 rounded-xl border border-emerald-100">
                                 <span className="font-bold text-slate-700 text-sm">買入 0050/VOO (目標 60%)</span>
                                 <span className="font-black text-blue-600 font-mono text-lg">NT$ {formatInt(strategicPlan.rebalanceTargets.stocks)}</span>
                             </div>
                             <div className="flex justify-between items-center bg-white/60 p-3 rounded-xl border border-emerald-100">
                                 <span className="font-bold text-slate-700 text-sm">買入 TLT (目標 30%)</span>
                                 <span className="font-black text-emerald-600 font-mono text-lg">NT$ {formatInt(strategicPlan.rebalanceTargets.bonds)}</span>
                             </div>
                             <div className="flex justify-between items-center bg-white/60 p-3 rounded-xl border border-emerald-100">
                                 <span className="font-bold text-slate-700 text-sm">買入 IAU / 保留現金 (目標 10%)</span>
                                 <span className="font-black text-amber-600 font-mono text-lg">NT$ {formatInt(strategicPlan.rebalanceTargets.alts)}</span>
                             </div>
                         </div>
                      </div>
                   </div>
                )}
                {viewingMonth > 1 && strategicPlan.isDca && (
                   <div onClick={()=>handleToggleTask('dca-monthly')} className="p-8 rounded-[2.5rem] border-2 border-blue-100 bg-blue-50/20 cursor-pointer hover:shadow-md transition-all text-left">
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start text-left">
                         <div className="md:col-span-5 flex items-center gap-4 text-left">
                            <div className={`w-12 h-12 rounded-2xl border-2 flex items-center justify-center shrink-0 text-left ${tasksChecked['dca-monthly'] ? 'bg-blue-500 border-blue-500 text-white' : 'border-blue-200'}`}>
                               {tasksChecked['dca-monthly'] && <Check size={24} className="text-white"/>}
                            </div>
                            <div className="text-left">
                               <p className={`font-black text-2xl text-blue-900 text-left ${tasksChecked['dca-monthly'] && 'line-through opacity-40'}`}>本月定期定額配置</p>
                               <p className="text-xs text-blue-600 font-bold mt-1 tracking-widest uppercase">依 6:3:1 比例分配本月資金</p>
                            </div>
                         </div>
                         <div className="md:col-span-7 flex flex-col gap-3">
                             <div className="flex justify-between items-center bg-white/60 p-3 rounded-xl border border-blue-100">
                                 <span className="font-bold text-slate-700 text-sm">買入 0050/VOO (分配 60%)</span>
                                 <span className="font-black text-blue-600 font-mono text-lg">NT$ {formatInt(strategicPlan.dcaTargets.stocks)}</span>
                             </div>
                             <div className="flex justify-between items-center bg-white/60 p-3 rounded-xl border border-blue-100">
                                 <span className="font-bold text-slate-700 text-sm">買入 TLT (分配 30%)</span>
                                 <span className="font-black text-emerald-600 font-mono text-lg">NT$ {formatInt(strategicPlan.dcaTargets.bonds)}</span>
                             </div>
                             <div className="flex justify-between items-center bg-white/60 p-3 rounded-xl border border-blue-100">
                                 <span className="font-bold text-slate-700 text-sm">買入 IAU / 保留現金 (分配 10%)</span>
                                 <span className="font-black text-amber-600 font-mono text-lg">NT$ {formatInt(strategicPlan.dcaTargets.alts)}</span>
                             </div>
                         </div>
                      </div>
                   </div>
                )}
             </div>
             <div className="bg-slate-900 rounded-[3.5rem] p-12 flex flex-col items-center text-center space-y-8 text-white shadow-2xl text-left text-left">
                <div className="w-24 h-24 bg-blue-600 rounded-[2rem] flex items-center justify-center text-white shadow-xl shadow-blue-500/30 mb-2 text-left text-left"><Camera size={56}/></div>
                <h3 className="text-3xl font-black text-white text-center text-left">相機驗證：執行成果上傳</h3>
                <label className="bg-white/10 hover:bg-white/20 border-2 border-dashed border-white/20 hover:border-white/40 px-16 py-6 rounded-3xl cursor-pointer flex items-center gap-6 transition-all text-left text-left">
                   <input type="file" multiple className="hidden" onChange={handleFileChange} />
                   <Upload size={32}/> 上傳執行成交截圖
                </label>
                {uploadedFiles.length > 0 && <button onClick={startAnalysis} className="px-24 py-6 bg-emerald-500 hover:bg-emerald-600 text-white font-black rounded-3xl shadow-xl transition-all text-left text-left">確認執行成果並同步進度</button>}
             </div>
          </section>

          <section className="bg-white rounded-[3.5rem] shadow-sm border border-slate-100 overflow-hidden text-left text-left text-left">
            <div className="px-12 py-12 bg-slate-50/50 border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-8 text-left text-left">
               <h2 className="text-2xl font-black text-slate-900 flex items-center gap-4 text-left text-left"><Wallet size={36} className="text-slate-400"/> 區塊 4: 持股數據實時監控表</h2>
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
                      <th className="px-12 py-8 text-right">鋼鐵診斷</th>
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
                <h2 className="text-2xl font-black text-slate-900 mb-14 w-full text-left text-left">區塊 5: 資產分佈</h2>
                <div className="h-[28rem] w-full text-left text-left"><canvas ref={chartRef}></canvas></div>
             </div>
             <div className="bg-white rounded-[3.5rem] p-12 border border-slate-100 text-left">
                <h2 className="text-2xl font-black text-slate-900 mb-10 flex items-center gap-4 text-left"><Newspaper className="text-blue-600"/> 區塊 6: 總經風險分析 <span className="text-[10px] text-slate-400 bg-slate-100 px-3 py-1 rounded-full ml-2 font-bold tracking-widest">最後更新: {lastUpdated ? lastUpdated.toLocaleTimeString() : '-'}</span></h2>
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

          <section className="bg-[#0F172A] rounded-[3.5rem] p-12 text-white shadow-2xl relative overflow-hidden text-left text-left text-left">
             <div className="absolute top-0 right-0 p-10 opacity-10 text-left text-left text-left"><Globe size={200} /></div>
             <h2 className="text-2xl font-black mb-12 flex items-center gap-4 text-left"><Activity className="text-blue-400" /> 區塊 7: 全球實時行情數據 <span className="text-[10px] text-slate-500 bg-slate-800 px-2 py-0.5 rounded-full ml-2 text-left">最後更新: {lastUpdated ? lastUpdated.toLocaleTimeString() : '-'}</span></h2>
             <div className="grid grid-cols-2 md:grid-cols-4 gap-12 relative z-10 font-mono text-left">
                <div className="text-left text-left"><p className="text-xs text-slate-500 uppercase tracking-widest text-left">USD/TWD</p><p className="text-4xl font-black text-left">{Number(marketData.USD_TWD).toFixed(2)}</p></div>
                <div className="text-left text-left"><p className="text-xs text-slate-500 uppercase tracking-widest text-left text-left">BTC/USD</p><p className="text-4xl font-black text-left">{formatInt(marketData.BTC_USD)}</p></div>
                <div className="text-left text-left"><p className="text-xs text-slate-500 uppercase tracking-widest text-left text-left">加權指數</p><p className="text-4xl font-black text-left">{formatInt(marketData.TAIEX)}</p></div>
                <div className="text-left text-left"><p className="text-xs text-slate-500 uppercase tracking-widest text-left text-left text-left">S&P 500</p><p className="text-4xl font-black text-left">{formatInt(marketData.SP500)}</p></div>
             </div>
          </section>
        </div>
      </main>
    </div>
  );
};

export default App;