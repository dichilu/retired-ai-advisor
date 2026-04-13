// 這支檔案必須放在專案根目錄的 api 資料夾中 (即 /api/gemini.js)
// 這是 Vercel 特有的 Serverless Function 架構

// 增加 Vercel 的 Payload 接收上限 (處理圖片 Base64 需要較大容量)
export const config = {
  api: {
    bodyParser: {
      sizeLimit: '10mb',
    },
  },
};

export default async function handler(req, res) {
  // 1. 安全防護：只允許 POST 請求
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed. Only POST is supported.' });
  }

  // 2. 獲取隱藏在 Vercel 環境變數中的金鑰
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error("Server Error: GEMINI_API_KEY is not set in Vercel Environment Variables.");
    return res.status(500).json({ error: '伺服器未設定 AI 金鑰，請聯繫管理員。' });
  }

  try {
    // 3. 組合 Google API 網址 (我們一律使用最新的 2.5-flash)
    const googleUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`;

    // 4. 將前端傳來的 body 原封不動轉發給 Google
    const response = await fetch(googleUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(req.body)
    });

    const data = await response.json();

    // 5. 處理 Google 回傳的錯誤
    if (!response.ok) {
      console.error("Google API Error:", data);
      return res.status(response.status).json({ 
        error: data.error?.message || 'Google AI 伺服器回應異常' 
      });
    }

    // 6. 成功，將 AI 結果回傳給前端
    return res.status(200).json(data);

  } catch (error) {
    console.error("Serverless Function Error:", error);
    return res.status(500).json({ error: '伺服器內部發生預期外的錯誤。' });
  }
}