import OpenAI from "openai";
import readline from "readline";

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

const client = new OpenAI({
  baseURL: "http://localhost:11434/v1",
  apiKey: "ollama" // dummy key (required but not validated)
});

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

  const startTime = Date.now(); // Start time logging

  const response = await client.chat.completions.create({
    model: selectedModel,
    messages: [
      { role: "user", content: "Hello from local LLaMA!" }
    ],
    extra_body: {
        keep_alive: '5m' // Updated to keep the model loaded for 5 minutes
    }
  });

  const endTime = Date.now(); // End time logging
  console.log(`Processing time: ${(endTime - startTime) / 1000}s`); // Log processing time in seconds

  console.log(response.choices[0].message.content);
  rl.close();
});