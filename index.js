import OpenAI from "openai";
import readline from "readline";
import { chromium } from "playwright";

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

const client = new OpenAI({
  baseURL: "http://localhost:11434/v1",
  apiKey: "ollama" // dummy key (required but not validated)
});

// Web search function using Playwright + DuckDuckGo
async function webSearch(query) {
  console.log(`\nSearching DuckDuckGo for: "${query}"`);
  const browser = await chromium.launch({ headless: false });
  const page = await browser.newPage();
  
  // Set user agent to avoid being blocked
  await page.setExtraHTTPHeaders({
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
  });
  
  try {
    await page.goto(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, { waitUntil: 'domcontentloaded' });
    
    // Wait a bit for content to load
    await page.waitForTimeout(2000);
    
    // Extract search result URLs
    const urls = await page.evaluate(() => {
      const resultItems = [];
      
      // Try multiple selector strategies
      const links = document.querySelectorAll('.result__a, .links_main a, a.result-link');
      
      links.forEach((link, index) => {
        if (index >= 5) return; // Limit to 5 results
        
        if (link.href && !link.href.includes('duckduckgo.com')) {
          resultItems.push({
            title: link.textContent.trim() || link.href,
            url: link.href
          });
        }
      });
      
      return resultItems;
    });
    
    if (urls.length === 0) {
      console.log('No results found. Please try a different query.');
      await browser.close();
      return [];
    }
    
    console.log(`Found ${urls.length} results. Now fetching content from each page in parallel...\n`);
    
    // Visit all URLs in parallel and extract content
    const fetchPromises = urls.map(async ({ title, url }, index) => {
      const context = await browser.newContext({
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
      });
      const newPage = await context.newPage();
      
      console.log(`[${index + 1}/${urls.length}] Fetching: ${url}`);
      
      try {
        await newPage.goto(url, { timeout: 20000, waitUntil: 'load' });
        
        // Extract main content from the page
        const content = await newPage.evaluate(() => {
          // Remove script, style, nav, footer, ads
          const unwanted = document.querySelectorAll('script, style, nav, footer, aside, [class*="ad"], [id*="ad"]');
          unwanted.forEach(el => el.remove());
          
          // Try to find main content area
          const main = document.querySelector('main, article, .content, #content, .post, .entry-content');
          const textContent = main ? main.innerText : document.body.innerText;
          
          // Clean up and limit length
          return textContent
            .replace(/\s+/g, ' ')
            .trim()
            .substring(0, 3000); // Limit to 3000 chars per page
        });
        
        await context.close();
        
        return {
          title,
          url,
          content
        };
      } catch (error) {
        console.log(`   Error fetching ${url}: ${error.message}`);
        await context.close();
        
        return {
          title,
          url,
          content: 'Could not fetch content from this page.'
        };
      }
    });
    
    const detailedResults = await Promise.all(fetchPromises);
    
    await browser.close();
    
    console.log(`\nSuccessfully fetched content from ${detailedResults.length} pages\n`);
    return detailedResults;
  } catch (error) {
    console.error('Search error:', error.message);
    await browser.close();
    return [];
  }
}

// Check which models are currently running
const psRes = await fetch("http://localhost:11434/api/ps");
const psData = await psRes.json();
const runningModels = psData.models?.map((m) => m.name) || [];

const models = [
  "deepseek-r1:32b",
  "deepseek-r1:1.5b",
  "nomic-embed-text:latest",
  "qwen2.5-coder:1.5b-base",
  "llama3.1:8b"
];

// Build the question with running status
let question = "Which model do you want to use?\n";
models.forEach((model, index) => {
  const isRunning = runningModels.includes(model);
  const status = isRunning ? " ✓ (running)" : "";
  question += `${index + 1}. ${model}${status}\n`;
});
question += "Enter the number: ";

rl.question(question, async (answer) => {
  const selectedModel = models[parseInt(answer) - 1];

  if (!selectedModel) {
    console.log("Invalid selection. Exiting.");
    rl.close();
    return;
  }

  console.log(`Using model: ${selectedModel}`);

  // Check if model is already loaded in memory
  const isLoaded = runningModels.includes(selectedModel);
  console.log(isLoaded ? `Model "${selectedModel}" is already loaded in memory.` : `Model "${selectedModel}" is not loaded yet, loading now...`);

  // Ask if user wants to perform a web search
  rl.question("\nDo you want to perform a web search? (y/n): ", async (searchAnswer) => {
    const webSearchEnabled = searchAnswer.toLowerCase() === 'y';

    // Ask for the query/question
    const userQuery = await new Promise((resolve) => {
      rl.question("Enter your query: ", resolve);
    });

    let userMessage = userQuery;

    // If web search is enabled, search first then add context
    if (webSearchEnabled) {
      const searchResults = await webSearch(userQuery);

      // Add search results to the context
      if (searchResults.length > 0) {
        const searchContext = searchResults.map((r, i) => 
          `--- Source ${i + 1}: ${r.title} ---\nURL: ${r.url}\n\n${r.content}\n`
        ).join('\n');
        
        userMessage = `I need you to answer this question based on the following web sources:\n\n${searchContext}\n\nQuestion: ${userQuery}`;
      }
    }

    const startTime = Date.now(); // Start time logging

    const response = await client.chat.completions.create({
      model: selectedModel,
      messages: [
        { role: "user", content: userMessage }
      ],
      extra_body: {
          keep_alive: '5m' // Updated to keep the model loaded for 5 minutes
      }
    });

    const endTime = Date.now(); // End time logging
    console.log(`\nProcessing time: ${(endTime - startTime) / 1000}s`); // Log processing time in seconds

    console.log('\nResponse:');
    console.log(response.choices[0].message.content);
    rl.close();
  });
});