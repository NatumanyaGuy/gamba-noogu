const express = require("express");
const axios = require("axios");
const bodyParser = require("body-parser");
require("dotenv").config();

const app = express();
const PORT = process.env.PORT || 3000;

// Configuration from environment variables
const EVOLUTION_API_URL = process.env.EVOLUTION_API_URL;
const INSTANCE_NAME = process.env.INSTANCE_NAME;
const API_KEY = process.env.API_KEY;
const TAVILY_API_KEY = process.env.TAVILY_API_KEY;
const GOOGLE_API_KEY = process.env.GOOGLE_API_KEY;

// Middleware
app.use(bodyParser.json());
app.use(express.json());

// Headers for Evolution API requests
const getHeaders = () => ({
  "Content-Type": "application/json",
  apikey: API_KEY,
});

// Function to send a message
async function sendMessage(to, message) {
  try {
    const response = await axios.post(
      `${EVOLUTION_API_URL}/message/sendText/${INSTANCE_NAME}`,
      {
        number: to,
        text: message,
      },
      {
        headers: getHeaders(),
      }
    );

    console.log("Message sent successfully:", response.data);
    return response.data;
  } catch (error) {
    console.error(
      "Error sending message:",
      error.response?.data || error.message
    );
    throw error;
  }
}

// Helper: Clean LLM response (remove ```json etc.)
function cleanJsonString(str) {
  return str
    .trim()
    .replace(/^```(?:json)?\s*([\s\S]*)\s*```$/g, "$1")
    .trim();
}

// Process user input with LLM to detect intent and generate query
async function processWithLLM(userInput) {
  const systemPrompt = `You are an AI assistant for a chatbot named Noogu ("Gamba Noogu" = "Talk to this one"). 

Analyze the user's message and determine:
1. INTENT: "resource_search" or "general_conversation"
2. If resource_search, generate a search query using:
   "contact information - including phone numbers, emails, whatsapp numbers, etc. for organizations that work and support [subject] in [location]"
   Default location to "Uganda".

Respond with ONLY a JSON object:
{
  "intent": "resource_search" | "general_conversation",
  "search_query": "query" | null,
  "conversation_response": "response" | null
}

⚠️ Do NOT wrap in markdown or backticks.`;

  try {
    const response = await axios.post(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash-lite:generateContent",
      {
        contents: [
          {
            parts: [
              {
                text: `System: ${systemPrompt}\n\nUser: ${userInput}`,
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          maxOutputTokens: 2048,
        },
      },
      {
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": GOOGLE_API_KEY,
        },
      }
    );

    const content = response.data.candidates[0].content.parts[0].text;
    const cleaned = cleanJsonString(content);
    return JSON.parse(cleaned);
  } catch (error) {
    console.error("LLM processing error:", error);
    return {
      intent: /help|support|need|find|contact/i.test(userInput)
        ? "resource_search"
        : "general_conversation",
      search_query: /help|support/i.test(userInput)
        ? "contact information for women support organizations in Uganda"
        : null,
      conversation_response:
        "Thank you for reaching out. I'm Noogu, here to help you find support. What are you looking for?",
    };
  }
}

// Extract structured contact info using LLM
async function extractContactInfo(content, url, title) {
  try {
    const prompt = `Extract detailed info about the organization. Return ONLY JSON:
{
  "organizationName": string | null,
  "phone": string | null,
  "whatsapp": string | null,
  "email": string | null,
  "website": string | null,
  "location": string | null,
  "services": string | null,
  "socialMedia": {
    "facebook": string | null,
    "twitter": string | null,
    "instagram": string | null
  } | null,
  "profile": string | null
}

Rules:
- "location": extract plot, street, district, city if available (e.g., 'Plot 34, Jinja Road, Kampala')
- "services": short list of key services (e.g., 'HIV testing, counseling, ART')
- "profile": 1-sentence summary of what the organization does.
- Normalize Ugandan numbers to +256
- Use null if missing
- Do NOT invent data

Content: """${content.substring(0, 3000)}"""
URL: ${url}
Title: ${title}`;

    const response = await axios.post(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash-lite:generateContent",
      {
        contents: [
          {
            parts: [
              {
                text: prompt,
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          maxOutputTokens: 2048,
        },
      },
      {
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": GOOGLE_API_KEY,
        },
      }
    );

    const content_result = response.data.candidates[0].content.parts[0].text;
    const cleaned = cleanJsonString(content_result);
    return JSON.parse(cleaned);
  } catch (err) {
    console.error("Contact extraction failed:", err);
    return null;
  }
}

// Format extracted contact for WhatsApp
function formatForWhatsApp(contacts) {
  const resultLines = [];

  resultLines.push("Here are some organizations that can help:\n");

  contacts.forEach((contact, i) => {
    const lines = [];

    // 1. Name
    if (contact.organizationName) lines.push(`*${contact.organizationName}*`);

    // 2. Profile (short description)
    if (contact.profile) lines.push(`📘 ${contact.profile}`);

    // 3. Services
    if (contact.services)
      lines.push(
        `🛠️ ${contact.services.substring(0, 100)}${
          contact.services.length > 100 ? "..." : ""
        }`
      );

    // 4. Contact
    if (contact.phone) lines.push(`📞 ${contact.phone}`);
    if (contact.whatsapp) lines.push(`💬 WhatsApp: ${contact.whatsapp}`);
    if (contact.email) lines.push(`📧 ${contact.email}`);

    // 5. Location
    if (contact.location) lines.push(`📍 ${contact.location}`);

    // 6. Website
    if (contact.website) {
      try {
        const domain = new URL(contact.website).hostname.replace("www.", "");
        lines.push(`🌐 ${domain}`);
      } catch (e) {
        lines.push(`🌐 ${contact.website}`);
      }
    }

    // 7. Social Media
    const socials = [];
    if (contact.socialMedia?.facebook)
      socials.push(`📘 Facebook: ${contact.socialMedia.facebook}`);
    if (contact.socialMedia?.twitter)
      socials.push(`🐦 X: ${contact.socialMedia.twitter}`);
    if (contact.socialMedia?.instagram)
      socials.push(`📸 Instagram: ${contact.socialMedia.instagram}`);

    if (socials.length > 0) {
      lines.push(...socials);
    }

    resultLines.push(lines.join("\n"));
  });

  resultLines.push('\n"Gamba Noogu" – Talk to this one 🤝');
  return resultLines.join("\n\n");
}

// Search using Tavily API
async function searchTavily(query) {
  console.log("Searching for:", query);
  const requestBody = {
    query,
    max_results: 4,
    include_raw_content: true,
    country: "uganda",
  };

  const response = await axios.post(
    "https://api.tavily.com/search",
    {
      ...requestBody,
    },
    {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TAVILY_API_KEY}`,
      },
    }
  );

  if (response.status !== 200) throw new Error("Tavily error");
  return response.data;
}

// Process message with Noogu logic
async function processNooguMessage(userMessage) {
  try {
    const llmResult = await processWithLLM(userMessage);

    let botResponse;
    if (llmResult.intent === "resource_search" && llmResult.search_query) {
      const searchResults = await searchTavily(llmResult.search_query);
      const extractedContacts = await Promise.all(
        searchResults.results.map((r) =>
          extractContactInfo(r.content, r.url, r.title)
        )
      );

      const validContacts = extractedContacts.filter(
        (c) => c && (c.phone || c.whatsapp || c.email)
      );

      if (validContacts.length > 0) {
        const topThree = validContacts.slice(0, 2);
        botResponse = formatForWhatsApp(topThree);
      } else {
        botResponse =
          "I found some organizations, but couldn't extract contact details. Try visiting:\n" +
          searchResults.results
            .slice(0, 2)
            .map((r) => `🔗 ${r.url}`)
            .join("\n");
      }
    } else {
      botResponse =
        llmResult.conversation_response ||
        "I'm here to help. What do you need?";
    }

    return botResponse;
  } catch (error) {
    console.error("Error processing message:", error);
    return "I'm sorry, I couldn't process that. Please try again later.";
  }
}

// Store user sessions to prevent spam
const userSessions = new Map();
const RATE_LIMIT_WINDOW = 60000; // 1 minute
const MAX_MESSAGES_PER_WINDOW = 5;

function isRateLimited(userId) {
  const now = Date.now();
  const userSession = userSessions.get(userId) || {
    messages: [],
    lastReset: now,
  };

  // Reset if window expired
  if (now - userSession.lastReset > RATE_LIMIT_WINDOW) {
    userSession.messages = [];
    userSession.lastReset = now;
  }

  // Check if rate limited
  if (userSession.messages.length >= MAX_MESSAGES_PER_WINDOW) {
    return true;
  }

  // Add current message
  userSession.messages.push(now);
  userSessions.set(userId, userSession);

  return false;
}

// Webhook endpoint to receive messages
app.post("/webhook", async (req, res) => {
  try {
    const webhookData = req.body;
    console.log("Received webhook:", JSON.stringify(webhookData, null, 2));

    // Check if it's a message event
    if (webhookData.event === "messages.upsert") {
      const message = webhookData.data;

      // Only process incoming messages (not sent by us)
      if (!message.key.fromMe && message.message) {
        const from = message.key.remoteJid;
        const messageText =
          message.message.conversation ||
          message.message.extendedTextMessage?.text ||
          null;

        // Skip if not a text message
        if (!messageText) {
          console.log("Skipping non-text message");
          return res
            .status(200)
            .json({ status: "success", message: "Non-text message ignored" });
        }

        console.log(`Received message from ${from}: ${messageText}`);

        // Rate limiting
        if (isRateLimited(from)) {
          await sendMessage(
            from,
            "Please wait a moment before sending another message. I'm here to help when you're ready! 🤝"
          );
          return res
            .status(200)
            .json({ status: "success", message: "Rate limited" });
        }

        // Send initial greeting if it's first interaction
        if (
          messageText.toLowerCase().includes("hello") ||
          messageText.toLowerCase().includes("hi")
        ) {
          const greeting = `Hi, I'm *Noogu* 🤝

"Gamba Noogu" means "talk to this one". I'm here to help you find women's support services in Uganda — whether it's for HIV, domestic violence, single mothers, or more.

Ask me anything. You're not alone 💛`;

          await sendMessage(from, greeting);
        } else {
          // Process with Noogu logic
          const response = await processNooguMessage(messageText);
          await sendMessage(from, response);
        }
      }
    }

    res.status(200).json({ status: "success", message: "Webhook received" });
  } catch (error) {
    console.error("Error processing webhook:", error);
    res.status(500).json({ status: "error", message: error.message });
  }
});

// Health check endpoint
app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    message: "Noogu WhatsApp Bot is running",
    timestamp: new Date().toISOString(),
  });
});

// Endpoint to send manual messages
app.post("/send", async (req, res) => {
  try {
    const { to, message } = req.body;

    if (!to || !message) {
      return res.status(400).json({
        status: "error",
        message: "Missing required fields: to, message",
      });
    }

    const result = await sendMessage(to, message);
    res.json({ status: "success", data: result });
  } catch (error) {
    res.status(500).json({ status: "error", message: error.message });
  }
});

// Endpoint to get instance information
app.get("/instance", async (req, res) => {
  try {
    const response = await axios.get(
      `${EVOLUTION_API_URL}/instance/fetchInstances`,
      {
        headers: getHeaders(),
      }
    );

    res.json({ status: "success", data: response.data });
  } catch (error) {
    res.status(500).json({ status: "error", message: error.message });
  }
});

// Start the server
app.listen(PORT, () => {
  console.log(`🤖 Noogu WhatsApp Bot running on port ${PORT}`);
  console.log(`📱 Webhook URL: http://localhost:${PORT}/webhook`);
  console.log(`🏥 Health check: http://localhost:${PORT}/health`);
  console.log(`💬 Send message: POST http://localhost:${PORT}/send`);
  console.log(`📋 Instance info: GET http://localhost:${PORT}/instance`);

  // Validate required environment variables
  const requiredVars = [
    "EVOLUTION_API_URL",
    "INSTANCE_NAME",
    "API_KEY",
    "TAVILY_API_KEY",
    "GOOGLE_API_KEY",
  ];
  const missingVars = requiredVars.filter((varName) => !process.env[varName]);

  if (missingVars.length > 0) {
    console.error(
      "⚠️  Missing required environment variables:",
      missingVars.join(", ")
    );
    console.error("Please check your .env file");
  }
});

// Graceful shutdown
process.on("SIGINT", () => {
  console.log("\n🛑 Shutting down Noogu bot gracefully...");
  process.exit(0);
});
