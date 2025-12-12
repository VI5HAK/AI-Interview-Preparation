/**
 * Create/Edit Interview Page Component
 * Handles both creation and editing of mock interviews
 * Allows users to configure interview parameters and questions
 */

import { FormMockInterview } from "@/components/form-mock-interview";
import { db } from "@/config/firebase.config";
import { Interview } from "@/types";
import { doc, getDoc } from "firebase/firestore";
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";

/**
 * CreateEditPage Component
 * Manages the interview creation/editing process:
 * - Fetches existing interview data if editing
 * - Renders the interview configuration form
 * - Handles form submission and data persistence
 */
export const CreateEditPage = () => {
  // Route parameters and state management
  const { interviewId } = useParams<{ interviewId: string }>();
  const [interview, setInterview] = useState<Interview | null>(null);

  /**
   * Effect hook to fetch interview data
   * Runs when interviewId changes
   * Only fetches data if editing an existing interview
   */
  useEffect(() => {
    const fetchInterview = async () => {
      if (interviewId) {
        try {
          // Use getDocFromCache first, then fallback to server if needed
          const interviewDoc = await getDoc(doc(db, "interviews", interviewId));
          if (interviewDoc.exists()) {
            setInterview({
              id: interviewDoc.id,
              ...interviewDoc.data(),
            } as Interview);
          }
        } catch (error) {
          // Silently handle offline errors - form will work in create mode
          // Only log if it's not an offline error
          if (error && typeof error === "object" && "code" in error) {
            const firebaseError = error as { code: string; message?: string };
            if (
              firebaseError.code !== "unavailable" &&
              !firebaseError.message?.includes("client is offline")
            ) {
              console.error("Error fetching interview:", error);
            }
          } else {
            console.error("Error fetching interview:", error);
          }
        }
      }
    };

    fetchInterview();
  }, [interviewId]);

  return (
    <div className="my-4 flex-col w-full">
      {/* Interview Configuration Form */}
      <FormMockInterview initialData={interview} />
    </div>
  );
};
