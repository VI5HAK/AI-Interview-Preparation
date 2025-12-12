import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { FormProvider, useForm } from "react-hook-form";

import { Interview } from "@/types";

import { CustomBreadCrumb } from "./custom-bread-crumb";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@clerk/clerk-react";
import { toast } from "sonner";
import { Headings } from "./headings";
import { Button } from "./ui/button";
import { Loader, Trash2 } from "lucide-react";
import { Separator } from "./ui/separator";
import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "./ui/form";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { GoogleGenerativeAI, HarmCategory, HarmBlockThreshold } from "@google/generative-ai";
import {
  addDoc,
  collection,
  doc,
  serverTimestamp,
  updateDoc,
  enableNetwork,
  waitForPendingWrites,
  query,
  where,
  getDocs,
  limit,
} from "firebase/firestore";
import { db } from "@/config/firebase.config";

// Component props interface - can receive initial interview data for editing mode
interface FormMockInterviewProps {
  initialData: Interview | null;
}

// Zod schema for form validation
// Defines validation rules for all form fields
const formSchema = z.object({
  position: z
    .string()
    .min(1, "Position is required")
    .max(100, "Position must be 100 characters or less"),
  description: z.string().min(10, "Description is required"),
  experience: z.coerce
    .number()
    .min(0, "Experience cannot be empty or negative"),
  techStack: z.string().min(1, "Tech stack must be at least a character"),
});

// TypeScript type derived from the Zod schema
type FormData = z.infer<typeof formSchema>;

export const FormMockInterview = ({ initialData }: FormMockInterviewProps) => {
  // Initialize form with react-hook-form and zod validation
  const form = useForm<FormData>({
    resolver: zodResolver(formSchema),
    defaultValues: initialData || {},
  });

  // Extract form state for conditional rendering
  const { isValid, isSubmitting } = form.formState;
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const { userId } = useAuth();

  // Dynamic text based on whether we're creating or editing
  const title = initialData
    ? initialData.position
    : "Create a new mock interview";

  const breadCrumpPage = initialData ? initialData?.position : "Create";
  const actions = initialData ? "Save Changes" : "Create";
  const toastMessage = initialData
    ? { title: "Updated..!", description: "Changes saved successfully..." }
    : { title: "Created..!", description: "New Mock Interview created..." };

  // Helper function to clean AI response text and extract JSON data
  const cleanAiResponse = (responseText: string) => {
    // Step 1: Trim any surrounding whitespace
    let cleanText = responseText.trim();

    // Step 2: Remove any occurrences of "json" or code block symbols (``` or `)
    cleanText = cleanText.replace(/(json|```|`)/g, "");

    // Step 3: Extract a JSON array by capturing text between square brackets
    const jsonArrayMatch = cleanText.match(/\[.*\]/s);
    if (jsonArrayMatch) {
      cleanText = jsonArrayMatch[0];
    } else {
      throw new Error("No JSON array found in response");
    }

    // Step 4: Try parsing as-is first (in case it's already valid JSON)
    try {
      return JSON.parse(cleanText);
    } catch (firstError) {
      console.log("First parse attempt failed, attempting to repair JSON...");
    }

    // Step 5: Repair JSON by fixing common issues
    // Process character by character, being careful with escape sequences
    let result = "";
    let inString = false;
    let escapeNext = false;
    let inUnicodeEscape = false;
    let unicodeCount = 0;

    for (let i = 0; i < cleanText.length; i++) {
      const char = cleanText[i];
      const charCode = char.charCodeAt(0);

      // Handle escape sequences
      if (escapeNext) {
        // We're in an escape sequence
        if (char === "u") {
          // Unicode escape sequence \uXXXX
          result += char;
          inUnicodeEscape = true;
          unicodeCount = 0;
        } else if (inUnicodeEscape && /[0-9a-fA-F]/.test(char)) {
          // Collecting unicode hex digits
          result += char;
          unicodeCount++;
          if (unicodeCount === 4) {
            inUnicodeEscape = false;
            escapeNext = false;
          }
        } else {
          // Other escape sequences (\n, \t, etc.)
          result += char;
          escapeNext = false;
          inUnicodeEscape = false;
        }
        continue;
      }

      // Check for backslash (start of escape sequence)
      if (char === "\\") {
        result += char;
        escapeNext = true;
        continue;
      }

      // Check for string delimiter
      if (char === '"') {
        inString = !inString;
        result += char;
        continue;
      }

      // Inside a string value
      if (inString) {
        // Escape control characters that aren't already escaped
        if (charCode < 32) {
          // Control characters need to be escaped
          if (char === "\n") {
            result += "\\n";
          } else if (char === "\r") {
            result += "\\r";
          } else if (char === "\t") {
            result += "\\t";
          } else {
            // Other control characters as unicode
            const code = charCode.toString(16).padStart(4, "0");
            result += `\\u${code}`;
          }
        } else if (char === '"' || char === "\\") {
          // These should already be handled, but just in case
          result += "\\" + char;
        } else {
          result += char;
        }
      } else {
        // Outside string - normalize whitespace but preserve structure
        if (char === "\n" || char === "\r") {
          // Replace newlines with space, but preserve if it's part of JSON structure
          const nextNonWhitespace = cleanText.slice(i + 1).match(/\S/);
          if (nextNonWhitespace && /[\[\]{}:,\"]/.test(nextNonWhitespace[0])) {
            // Keep newline if it's before a structural character
            result += " ";
          } else {
            result += " ";
          }
        } else if (char === "\t") {
          result += " ";
        } else {
          result += char;
        }
      }
    }

    // Step 6: Clean up extra whitespace outside strings
    // But be careful not to break string values
    let finalResult = "";
    inString = false;
    escapeNext = false;

    for (let i = 0; i < result.length; i++) {
      const char = result[i];
      
      if (escapeNext) {
        finalResult += char;
        escapeNext = false;
        continue;
      }

      if (char === "\\") {
        finalResult += char;
        escapeNext = true;
        continue;
      }

      if (char === '"') {
        inString = !inString;
        finalResult += char;
        continue;
      }

      if (!inString && (char === " " || char === "\n" || char === "\r" || char === "\t")) {
        // Collapse multiple whitespace outside strings
        if (finalResult[finalResult.length - 1] !== " " && 
            !/[\[\]{},:]/.test(finalResult[finalResult.length - 1] || "")) {
          finalResult += " ";
        }
      } else {
        finalResult += char;
      }
    }

    // Step 7: Try parsing the repaired JSON
    try {
      return JSON.parse(finalResult);
    } catch (error) {
      // Log the problematic JSON for debugging
      const errorMsg = error instanceof Error ? error.message : String(error);
      const positionMatch = errorMsg.match(/position (\d+)/);
      if (positionMatch) {
        const position = parseInt(positionMatch[1], 10);
        const start = Math.max(0, position - 100);
        const end = Math.min(finalResult.length, position + 100);
        console.error("JSON parsing error at position", position);
        console.error("Context around error:", finalResult.substring(start, end));
        console.error("Full JSON length:", finalResult.length);
      }
      
      // Last resort: try to extract and parse each object individually
      console.error("Repaired JSON still invalid, attempting fallback parsing...");
      try {
        // Try to find all objects in the array using a more robust regex
        const objectMatches = finalResult.match(/\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g);
        if (objectMatches && objectMatches.length > 0) {
          const parsed = objectMatches.map((obj, idx) => {
            try {
              return JSON.parse(obj);
            } catch (e) {
              console.warn(`Failed to parse object ${idx}:`, e);
              return null;
            }
          }).filter(obj => obj !== null);
          
          if (parsed.length > 0) {
            console.log(`Successfully parsed ${parsed.length} objects using fallback method`);
            return parsed;
          }
        }
      } catch (fallbackError) {
        console.error("Fallback parsing also failed:", fallbackError);
      }
      
      throw new Error("Invalid JSON format: " + errorMsg);
    }
  };

  // Function to generate interview questions using AI based on form data
  const generateAiResponse = async (data: FormData) => {
    console.log("Starting AI response generation...");
    
    // Check if API key is configured
    const apiKey = import.meta.env.VITE_GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error("Gemini API key is not configured. Please set VITE_GEMINI_API_KEY in your environment variables.");
    }

    // Create a fresh AI instance and model for this request
    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({
      model: "gemini-2.0-flash-lite",
      generationConfig: {
        temperature: 1,
        topP: 0.95,
        topK: 40,
        maxOutputTokens: 8192,
        responseMimeType: "text/plain",
      },
      safetySettings: [
        {
          category: HarmCategory.HARM_CATEGORY_HARASSMENT,
          threshold: HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE,
        },
        {
          category: HarmCategory.HARM_CATEGORY_HATE_SPEECH,
          threshold: HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE,
        },
        {
          category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT,
          threshold: HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE,
        },
        {
          category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT,
          threshold: HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE,
        },
      ],
    });

    // Construct a prompt that instructs the AI to generate interview questions
    const prompt = `
        As an experienced prompt engineer, generate a JSON array containing 5 technical interview questions along with detailed answers based on the following job information. Each object in the array should have the fields "question" and "answer", formatted as follows:

        [
          { "question": "<Question text>", "answer": "<Answer text>" },
          ...
        ]

        Job Information:
        - Job Position: ${data?.position}
        - Job Description: ${data?.description}
        - Years of Experience Required: ${data?.experience}
        - Tech Stacks: ${data?.techStack}

        The questions should assess skills in ${data?.techStack} development and best practices, problem-solving, and experience handling complex requirements. Please format the output strictly as an array of JSON objects without any additional labels, code blocks, or explanations. Return only the JSON array with questions and answers.
        `;

    console.log("Sending prompt to AI...");

    // Create a timeout controller
    let timeoutId: NodeJS.Timeout | null = null;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        console.error("AI request timed out after 60 seconds");
        reject(new Error("AI request timed out after 60 seconds"));
      }, 60000);
    });

    try {
      // Use generateContent instead of chat session for a one-off request
      console.log("Waiting for AI response...");
      const aiRequest = model.generateContent(prompt);
      
      const aiResult = await Promise.race([
        aiRequest,
        timeoutPromise,
      ]);
      
      // Clear timeout if request succeeded
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
      
      console.log("AI response received, cleaning...");
      const response = aiResult.response;
      const text = response.text();
      
      if (!text) {
        throw new Error("AI returned an empty response");
      }
      
      const cleanedResponse = cleanAiResponse(text);
      console.log("AI response cleaned successfully");
      return cleanedResponse;
    } catch (error) {
      // Clear timeout on error
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
      
      console.error("Error in generateAiResponse:", error);
      
      // Re-throw with more context
      if (error instanceof Error) {
        if (error.message.includes("timed out")) {
          throw new Error("AI request timed out. Please check your connection and try again.");
        }
        if (error.message.includes("429") || error.message.includes("Resource exhausted")) {
          throw new Error("AI service is currently busy. Please wait a moment and try again.");
        }
        if (error.message.includes("Invalid JSON format")) {
          throw new Error("AI returned invalid response format. Please try again.");
        }
        if (error.message.includes("API key")) {
          throw error;
        }
        if (error.message.includes("empty response")) {
          throw new Error("AI returned an empty response. Please try again.");
        }
        throw new Error(`AI request failed: ${error.message}`);
      }
      throw error;
    }
  };

  // Form submission handler
  const onSubmit = async (data: FormData) => {
    console.log("Form submission started", { isValid, hasInitialData: !!initialData });
    
    try {
      setLoading(true);
      console.log("Loading state set to true");

      if (initialData) {
        // Update existing interview document
        if (isValid) {
          console.log("Updating existing interview...");
          const aiResult = await generateAiResponse(data);
          console.log("AI result received, updating Firestore...");

          // Ensure Firestore network is enabled
          try {
            console.log("Ensuring Firestore network is enabled...");
            await enableNetwork(db);
            console.log("Firestore network enabled");
          } catch (networkError) {
            console.warn("Failed to enable network (may already be enabled):", networkError);
          }

          // Add timeout for Firestore operation
          const firestoreTimeout = new Promise<never>((_, reject) => {
            setTimeout(() => {
              console.error("Firestore operation timed out");
              reject(new Error("Firestore operation timed out after 30 seconds. Please check your internet connection."));
            }, 30000);
          });

          try {
            console.log("Starting Firestore update operation...");
            const updatePromise = updateDoc(doc(db, "interviews", initialData?.id), {
              questions: aiResult,
              ...data,
              updatedAt: serverTimestamp(),
            });

            await Promise.race([
              updatePromise,
              firestoreTimeout,
            ]);
            
            // Wait for pending writes to ensure data is synced (with timeout)
            try {
              console.log("Waiting for pending writes to sync...");
              const syncTimeout = new Promise<never>((_, reject) => {
                setTimeout(() => {
                  reject(new Error("Sync timeout"));
                }, 10000); // 10 second timeout for sync
              });
              
              await Promise.race([
                waitForPendingWrites(db),
                syncTimeout,
              ]);
              console.log("All pending writes synced");
            } catch (syncError) {
              console.warn("Warning: Could not wait for pending writes (write may still succeed):", syncError);
              // Don't throw - the write may have succeeded
            }
            
            console.log("Firestore updated successfully");
            toast(toastMessage.title, { description: toastMessage.description });
            navigate("/generate", { replace: true });
          } catch (firestoreError) {
            console.error("Firestore update error:", firestoreError);
            throw firestoreError;
          }
        } else {
          console.warn("Form is not valid, skipping update");
          setLoading(false);
          return;
        }
      } else {
        // Create a new interview document
        if (isValid) {
          console.log("Creating new interview...");
          const aiResult = await generateAiResponse(data);
          console.log("AI result received, saving to Firestore...");
          console.log("User ID:", userId);
          console.log("Data to save:", { ...data, questionsCount: aiResult?.length });

          // Check if userId is available
          if (!userId) {
            throw new Error("User ID is not available. Please sign in and try again.");
          }

          // Ensure Firestore network is enabled
          try {
            console.log("Ensuring Firestore network is enabled...");
            await enableNetwork(db);
            console.log("Firestore network enabled");
          } catch (networkError) {
            console.warn("Failed to enable network (may already be enabled):", networkError);
          }

          // Prepare the data to write
          const interviewData = {
            ...data,
            userId,
            questions: aiResult,
            createdAt: serverTimestamp(),
          };
          
          // Log data size for debugging
          const dataSize = JSON.stringify(interviewData).length;
          console.log("Data size:", dataSize, "bytes");
          
          if (dataSize > 1000000) {
            console.warn("Warning: Data size exceeds 1MB, this may cause issues");
          }

          // Try the write with a longer timeout and better error handling
          console.log("Starting Firestore write operation...");
          
          let writeError: Error | null = null;
          let docRef: any = null;
          
          // Create the write promise with error handling
          const writePromise = addDoc(collection(db, "interviews"), interviewData)
            .then((result) => {
              docRef = result;
              return result;
            })
            .catch((error) => {
              writeError = error;
              console.error("Firestore write error caught:", error);
              console.error("Error code:", (error as any)?.code);
              console.error("Error message:", error.message);
              console.error("Full error:", error);
              throw error;
            });

          // Add timeout for Firestore operation (increased to 45 seconds)
          const firestoreTimeout = new Promise<never>((_, reject) => {
            setTimeout(() => {
              console.error("Firestore operation timed out after 45 seconds");
              if (writeError) {
                reject(writeError);
              } else {
                reject(new Error("Firestore operation timed out after 45 seconds. The write may have succeeded but not confirmed. Please check your interviews list."));
              }
            }, 45000);
          });

          try {
            docRef = await Promise.race([
              writePromise,
              firestoreTimeout,
            ]);
            
            console.log("Firestore write completed, document ID:", docRef.id);
            
            // Wait for pending writes to ensure data is synced (with timeout)
            try {
              console.log("Waiting for pending writes to sync...");
              const syncTimeout = new Promise<never>((_, reject) => {
                setTimeout(() => {
                  reject(new Error("Sync timeout"));
                }, 10000); // 10 second timeout for sync
              });
              
              await Promise.race([
                waitForPendingWrites(db),
                syncTimeout,
              ]);
              console.log("All pending writes synced");
            } catch (syncError) {
              console.warn("Warning: Could not wait for pending writes (write may still succeed):", syncError);
              // Don't throw - the write may have succeeded
            }

            console.log("Interview saved successfully");
            toast(toastMessage.title, { description: toastMessage.description });
            navigate("/generate", { replace: true });
          } catch (firestoreError) {
            console.error("Firestore save error:", firestoreError);
            
            // If it's a timeout, check if the write actually succeeded
            if (firestoreError instanceof Error && firestoreError.message.includes("timed out")) {
              console.log("Write timed out, checking if document was actually created...");
              
              try {
                // Try to find the interview we just created by checking recent interviews
                // with matching data
                const checkQuery = query(
                  collection(db, "interviews"),
                  where("userId", "==", userId),
                  where("position", "==", data.position),
                  limit(1)
                );
                
                const checkTimeout = new Promise<never>((_, reject) => {
                  setTimeout(() => reject(new Error("Check timeout")), 5000);
                });
                
                const snapshot = await Promise.race([
                  getDocs(checkQuery),
                  checkTimeout,
                ]);
                
                if (!snapshot.empty) {
                  const createdDoc = snapshot.docs[0];
                  console.log("Document was actually created! ID:", createdDoc.id);
                  toast.success("Interview created successfully", {
                    description: "The interview was saved (write confirmation was delayed).",
                  });
                  navigate("/generate", { replace: true });
                  return; // Exit early since we succeeded
                } else {
                  console.log("Document was not found - write likely failed");
                }
              } catch (checkError) {
                console.warn("Could not verify if document was created:", checkError);
                console.warn("Both write and read operations are timing out - this suggests a Firestore connectivity or security rules issue");
                // Continue to throw the original error
              }
            }
            
            throw firestoreError;
          }
        } else {
          console.warn("Form is not valid, skipping creation");
          setLoading(false);
          return;
        }
      }
    } catch (error) {
      console.error("Error creating interview:", error);
      console.error("Error details:", {
        message: error instanceof Error ? error.message : "Unknown error",
        stack: error instanceof Error ? error.stack : undefined,
      });
      
      // Provide specific error messages
      let errorMessage = "Something went wrong. Please try again later.";
      if (error instanceof Error) {
        if (error.message.includes("timed out") || error.message.includes("Firestore operation timed out")) {
          if (error.message.includes("may have succeeded")) {
            errorMessage = "The operation timed out, but it may have succeeded. Please check your interviews list. If the interview appears, you can ignore this error. If not, check your Firestore security rules and network connection.";
          } else {
            errorMessage = "Firestore operations are timing out. This usually means:\n1. Firestore security rules are blocking writes\n2. Network connectivity issues\n3. Browser extensions blocking Firebase\n\nPlease check your Firestore security rules in Firebase Console and ensure you have write permissions for the 'interviews' collection.";
          }
        } else if (error.message.includes("429") || error.message.includes("Resource exhausted")) {
          errorMessage = "AI service is currently busy. Please wait a moment and try again.";
        } else if (error.message.includes("Invalid JSON format")) {
          errorMessage = "AI returned an invalid response. Please try again.";
        } else if (error.message.includes("AI request failed")) {
          errorMessage = error.message;
        } else if (error.message.includes("client is offline") || error.message.includes("unavailable") || error.message.includes("Failed to get document")) {
          errorMessage = "You appear to be offline. Please check your network connection and try again.";
        } else if (error.message.includes("API key")) {
          errorMessage = error.message;
        } else if (error.message.includes("permission") || error.message.includes("Permission denied") || error.message.includes("permission-denied")) {
          errorMessage = "You don't have permission to perform this action. Please check your Firestore security rules in Firebase Console. You need write access to the 'interviews' collection.";
        } else if (error.message.includes("quota") || error.message.includes("resource-exhausted")) {
          errorMessage = "Firestore quota exceeded. Please try again later or contact support.";
        } else if (error.message.includes("unauthenticated") || error.message.includes("unauthenticated")) {
          errorMessage = "You are not authenticated. Please sign in and try again.";
        } else {
          errorMessage = `Error: ${error.message}`;
        }
      }
      
      toast.error("Error creating interview", {
        description: errorMessage,
      });
    } finally {
      console.log("Setting loading state to false");
      setLoading(false);
    }
  };

  // Populate form with existing data when editing
  useEffect(() => {
    if (initialData) {
      form.reset({
        position: initialData.position,
        description: initialData.description,
        experience: initialData.experience,
        techStack: initialData.techStack,
      });
    }
  }, [initialData, form]);

  return (
    <div className="w-full flex-col space-y-4">
      {/* Breadcrumb navigation */}
      <CustomBreadCrumb
        breadCrumbPage={breadCrumpPage}
        breadCrumpItems={[{ label: "Mock Interviews", link: "/generate" }]}
      />

      {/* Header with title and optional delete button */}
      <div className="mt-4 flex items-center justify-between w-full">
        <Headings title={title} isSubHeading />

        {initialData && (
          <Button size={"icon"} variant={"ghost"}>
            <Trash2 className="min-w-4 min-h-4 text-red-500" />
          </Button>
        )}
      </div>

      <Separator className="my-4" />

      <div className="my-6"></div>

      {/* Form with validation */}
      <FormProvider {...form}>
        <form
          onSubmit={form.handleSubmit(onSubmit)}
          className="w-full p-8 rounded-lg flex-col flex items-start justify-start gap-6 shadow-md "
        >
          {/* Job Position field */}
          <FormField
            control={form.control}
            name="position"
            render={({ field }) => (
              <FormItem className="w-full space-y-4">
                <div className="w-full flex items-center justify-between">
                  <FormLabel>Job Role / Job Position</FormLabel>
                  <FormMessage className="text-sm" />
                </div>
                <FormControl>
                  <Input
                    className="h-12"
                    disabled={loading}
                    placeholder="eg:- Full Stack Developer"
                    {...field}
                    value={field.value || ""}
                  />
                </FormControl>
              </FormItem>
            )}
          />

          {/* Job Description field */}
          <FormField
            control={form.control}
            name="description"
            render={({ field }) => (
              <FormItem className="w-full space-y-4">
                <div className="w-full flex items-center justify-between">
                  <FormLabel>Job Description</FormLabel>
                  <FormMessage className="text-sm" />
                </div>
                <FormControl>
                  <Textarea
                    className="h-12"
                    disabled={loading}
                    placeholder="eg:- describle your job role"
                    {...field}
                    value={field.value || ""}
                  />
                </FormControl>
              </FormItem>
            )}
          />

          {/* Years of Experience field */}
          <FormField
            control={form.control}
            name="experience"
            render={({ field }) => (
              <FormItem className="w-full space-y-4">
                <div className="w-full flex items-center justify-between">
                  <FormLabel>Years of Experience</FormLabel>
                  <FormMessage className="text-sm" />
                </div>
                <FormControl>
                  <Input
                    type="number"
                    className="h-12"
                    disabled={loading}
                    placeholder="eg:- 5 Years"
                    {...field}
                    value={field.value || ""}
                  />
                </FormControl>
              </FormItem>
            )}
          />

          {/* Tech Stack field */}
          <FormField
            control={form.control}
            name="techStack"
            render={({ field }) => (
              <FormItem className="w-full space-y-4">
                <div className="w-full flex items-center justify-between">
                  <FormLabel>Tech Stacks</FormLabel>
                  <FormMessage className="text-sm" />
                </div>
                <FormControl>
                  <Textarea
                    className="h-12"
                    disabled={loading}
                    placeholder="eg:- React, Typescript..."
                    {...field}
                    value={field.value || ""}
                  />
                </FormControl>
              </FormItem>
            )}
          />

          {/* Form action buttons */}
          <div className="w-full flex items-center justify-end gap-6">
            <Button
              type="reset"
              size={"sm"}
              variant={"outline"}
              disabled={isSubmitting || loading}
            >
              Reset
            </Button>
            <Button
              type="submit"
              size={"sm"}
              disabled={isSubmitting || !isValid || loading}
            >
              {loading ? (
                <Loader className="text-gray-50 animate-spin" />
              ) : (
                actions
              )}
            </Button>
          </div>
        </form>
      </FormProvider>
    </div>
  );
};
