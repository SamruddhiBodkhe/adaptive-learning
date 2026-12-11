// QuizAnalytics.js - A module to analyze quiz performance data and generate insights

import { getFirestore, collection, query, where, getDocs, doc, getDoc } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-firestore.js";
import CryptoJS from 'https://cdnjs.cloudflare.com/ajax/libs/crypto-js/4.1.1/crypto-js.min.js';

class QuizAnalytics {
    constructor(db, secretKey) {
        this.db = db;
        this.secretKey = secretKey; // For decrypting encrypted data
        this.ivLength = 16; // AES-256 IV length
    }

    // Decrypt data from Firebase
    decryptData(encryptedData) {
        try {
            // Split IV and encrypted data
            const parts = encryptedData.split(':');
            if (parts.length !== 2) {
                throw new Error("Invalid encrypted data format");
            }

            const iv = CryptoJS.enc.Hex.parse(parts[0]);
            const encrypted = parts[1];

            // Decrypt
            const decrypted = CryptoJS.AES.decrypt(encrypted, this.secretKey, {
                iv: iv,
                padding: CryptoJS.pad.Pkcs7,
                mode: CryptoJS.mode.CBC
            });

            // Convert to UTF8 string
            const decryptedString = decrypted.toString(CryptoJS.enc.Utf8);

            // Try to parse as JSON if possible
            try {
                return JSON.parse(decryptedString);
            } catch (e) {
                // If not valid JSON, return as string
                return decryptedString;
            }
        } catch (error) {
            console.error("Decryption error:", error);
            return null;
        }
    }

    // Get user quiz history
    async getUserQuizHistory(userEmail) {
        try {
            const historyRef = collection(this.db, "users", userEmail, "testHistory");
            const querySnapshot = await getDocs(historyRef);

            const history = [];
            querySnapshot.forEach((doc) => {
                const data = doc.data();

                // Try to decrypt encrypted data
                let decryptedData = null;
                if (data.encryptedData) {
                    decryptedData = this.decryptData(data.encryptedData);
                }

                history.push({
                    id: doc.id,
                    plainScore: data.plainScore,
                    date: data.date?.toDate() || new Date(),
                    checksum: data.checksum,
                    decryptedData: decryptedData
                });
            });

            return history.sort((a, b) => b.date - a.date); // Sort by date descending
        } catch (error) {
            console.error("Error getting user quiz history:", error);
            return [];
        }
    }

    // Get user profile
    async getUserProfile(userEmail) {
        try {
            const userRef = doc(this.db, "users", userEmail);
            const userDoc = await getDoc(userRef);

            if (userDoc.exists()) {
                return userDoc.data();
            } else {
                return null;
            }
        } catch (error) {
            console.error("Error getting user profile:", error);
            return null;
        }
    }

    // Analyze performance trends
    analyzePerformanceTrends(quizHistory) {
        if (!quizHistory || quizHistory.length === 0) {
            return { trend: "insufficient_data", message: "Not enough quiz attempts to analyze performance trends." };
        }

        // Extract scores
        const scores = quizHistory.map(quiz => quiz.plainScore);

        // Need at least 2 quizzes to detect a trend
        if (scores.length < 2) {
            return {
                trend: "baseline",
                message: "Completed 1 quiz. Complete more quizzes to see performance trends."
            };
        }

        // Calculate trend
        const firstHalf = scores.slice(Math.ceil(scores.length / 2)).reduce((sum, score) => sum + score, 0) /
            Math.ceil(scores.length / 2);
        const secondHalf = scores.slice(0, Math.floor(scores.length / 2)).reduce((sum, score) => sum + score, 0) /
            Math.floor(scores.length / 2);

        const difference = secondHalf - firstHalf;
        const percentChange = (difference / firstHalf) * 100;

        // Determine trend
        if (percentChange >= 5) {
            return {
                trend: "improving",
                percentChange: Math.round(percentChange),
                message: `Improving performance! Your recent quiz scores are about ${Math.round(percentChange)}% higher than earlier attempts.`
            };
        } else if (percentChange <= -5) {
            return {
                trend: "declining",
                percentChange: Math.round(Math.abs(percentChange)),
                message: `Your recent quiz scores are about ${Math.round(Math.abs(percentChange))}% lower than earlier attempts. Consider reviewing topics from your stronger performances.`
            };
        } else {
            return {
                trend: "stable",
                percentChange: Math.round(Math.abs(percentChange)),
                message: "Your performance has been stable. Consider increasing difficulty to challenge yourself further."
            };
        }
    }

    // Identify knowledge gaps from section scores
    identifyKnowledgeGaps(quizHistory) {
        if (!quizHistory || quizHistory.length === 0) {
            return { gaps: [], message: "Complete quizzes to identify knowledge gaps." };
        }

        // Collect section scores across all quizzes
        const sectionScores = {};

        quizHistory.forEach(quiz => {
            if (quiz.decryptedData?.sectionScores) {
                Object.entries(quiz.decryptedData.sectionScores).forEach(([section, score]) => {
                    if (!sectionScores[section]) {
                        sectionScores[section] = { total: 0, correct: 0, quizCount: 0 };
                    }

                    sectionScores[section].total += score.total;
                    sectionScores[section].correct += score.correct;
                    sectionScores[section].quizCount += 1;
                });
            }
        });

        // Calculate percentage scores and find weakest sections
        const sectionPerformance = Object.entries(sectionScores).map(([section, scores]) => {
            const percentageScore = scores.total > 0 ? (scores.correct / scores.total) * 100 : 0;
            return {
                section,
                percentageScore: Math.round(percentageScore),
                quizCount: scores.quizCount
            };
        }).sort((a, b) => a.percentageScore - b.percentageScore);

        // Identify gaps (sections with < 70% score)
        const gaps = sectionPerformance.filter(section => section.percentageScore < 70);

        if (gaps.length === 0) {
            return {
                gaps: [],
                message: "No significant knowledge gaps detected. You're performing well across all sections!",
                sectionPerformance
            };
        }

        return {
            gaps,
            message: `You may want to focus on ${gaps.map(g => g.section).join(", ")} where your score is lower than 70%.`,
            sectionPerformance
        };
    }

    // Analyze time efficiency
    analyzeTimeEfficiency(quizHistory) {
        if (!quizHistory || quizHistory.length === 0) {
            return { efficiency: "unknown", message: "Complete quizzes to analyze time efficiency." };
        }

        const quizzesWithTime = quizHistory.filter(quiz => quiz.decryptedData?.completionTime);

        if (quizzesWithTime.length === 0) {
            return { efficiency: "unknown", message: "No time data available." };
        }

        // Calculate average time per question
        const timePerQuestion = quizzesWithTime.map(quiz => {
            const totalQuestions = quiz.decryptedData.totalQuestions || 40; // Default to 40 if not specified
            return quiz.decryptedData.completionTime / totalQuestions;
        });

        const avgTimePerQuestion = timePerQuestion.reduce((sum, time) => sum + time, 0) / timePerQuestion.length;

        // Analyze time efficiency
        if (avgTimePerQuestion < 20) {
            return {
                efficiency: "very_fast",
                avgSeconds: Math.round(avgTimePerQuestion),
                message: "You're completing questions very quickly. Are you confident in your answers or rushing? Consider checking your accuracy rate."
            };
        } else if (avgTimePerQuestion < 35) {
            return {
                efficiency: "efficient",
                avgSeconds: Math.round(avgTimePerQuestion),
                message: "You have good time efficiency, balancing speed and accuracy."
            };
        } else if (avgTimePerQuestion < 60) {
            return {
                efficiency: "methodical",
                avgSeconds: Math.round(avgTimePerQuestion),
                message: "You're taking your time with questions, which is fine if your accuracy is high."
            };
        } else {
            return {
                efficiency: "slow",
                avgSeconds: Math.round(avgTimePerQuestion),
                message: "You're spending a lot of time on each question. Try to improve your speed while maintaining accuracy."
            };
        }
    }

    // Generate difficulty adaptation recommendations
    generateDifficultyRecommendations(quizHistory) {
        if (!quizHistory || quizHistory.length === 0) {
            return { recommendation: "baseline", message: "Complete more quizzes to receive difficulty recommendations." };
        }

        // Get the most recent quiz
        const latestQuiz = quizHistory[0];

        if (!latestQuiz.decryptedData) {
            return { recommendation: "unknown", message: "Couldn't analyze latest quiz data." };
        }

        const score = latestQuiz.plainScore;

        // Make recommendations based on score
        if (score >= 90) {
            return {
                recommendation: "increase_difficulty",
                message: "You're performing excellently! Consider increasing the difficulty of your quizzes to challenge yourself further."
            };
        } else if (score >= 70) {
            return {
                recommendation: "maintain_difficulty",
                message: "You're performing well at your current difficulty level. Continue to reinforce your knowledge."
            };
        } else {
            return {
                recommendation: "decrease_difficulty",
                message: "You might benefit from reviewing foundational concepts or decreasing the difficulty to build confidence."
            };
        }
    }

    // Comprehensive analysis to generate actionable insights
    async generateInsights(userEmail) {
        try {
            // Get data
            const userProfile = await this.getUserProfile(userEmail);
            const quizHistory = await this.getUserQuizHistory(userEmail);

            if (!userProfile) {
                return {
                    success: false,
                    message: "User profile not found."
                };
            }

            // Generate various insights
            const performanceTrends = this.analyzePerformanceTrends(quizHistory);
            const knowledgeGaps = this.identifyKnowledgeGaps(quizHistory);
            const timeEfficiency = this.analyzeTimeEfficiency(quizHistory);
            const difficultyRecommendations = this.generateDifficultyRecommendations(quizHistory);

            // Compile comprehensive insights
            const testsCompleted = userProfile.testsAttempted || 0;
            const lastScore = userProfile.lastTestScore || 0;

            let primaryInsight = "";

            // Determine primary insight based on the data
            if (knowledgeGaps.gaps.length > 0) {
                primaryInsight = `Focus your study on ${knowledgeGaps.gaps[0].section} where your score (${knowledgeGaps.gaps[0].percentageScore}%) indicates room for improvement.`;
            } else if (performanceTrends.trend === "declining") {
                primaryInsight = "Your performance has been declining. Consider revising your study strategy or reviewing previous materials.";
            } else if (timeEfficiency.efficiency === "very_fast" && lastScore < 70) {
                primaryInsight = "You're answering quickly but may be sacrificing accuracy. Try to carefully read each question before answering.";
            } else if (difficultyRecommendations.recommendation === "increase_difficulty") {
                primaryInsight = "Your consistently high scores suggest you're ready for more challenging material.";
            } else if (testsCompleted < 3) {
                primaryInsight = "Complete more quizzes to receive more detailed insights on your learning patterns.";
            } else {
                primaryInsight = "Keep up the good work and maintain your current study strategy.";
            }

            // Compile all insights
            return {
                success: true,
                user: {
                    email: userEmail,
                    testsCompleted,
                    lastScore
                },
                primaryInsight,
                performanceTrends,
                knowledgeGaps,
                timeEfficiency,
                difficultyRecommendations,
                quizHistory: quizHistory.map(h => ({
                    date: h.date,
                    score: h.plainScore
                })).slice(0, 5) // Include only the 5 most recent for brevity
            };
        } catch (error) {
            console.error("Error generating insights:", error);
            return {
                success: false,
                message: "Error generating insights. Please try again later."
            };
        }
    }

    // Format insights for display
    formatInsightsForDisplay(insights) {
        if (!insights.success) {
            return `<div class="analytics-error">
        <h3>Could Not Generate Insights</h3>
        <p>${insights.message}</p>
      </div>`;
        }

        const scoreHistory = insights.quizHistory.map(q =>
            `<div class="score-item">
        <span class="score-date">${q.date.toLocaleDateString()}</span>
        <span class="score-value">${q.score}%</span>
        <div class="score-bar" style="width: ${q.score}%"></div>
      </div>`
        ).join('');

        let gapsContent = '';
        if (insights.knowledgeGaps.gaps.length > 0) {
            gapsContent = insights.knowledgeGaps.gaps.map(gap =>
                `<div class="gap-item">
          <span class="gap-section">${gap.section}</span>
          <span class="gap-score">${gap.percentageScore}%</span>
          <div class="gap-bar" style="width: ${gap.percentageScore}%"></div>
        </div>`
            ).join('');
        } else {
            gapsContent = '<p class="no-gaps">No significant knowledge gaps detected.</p>';
        }

        return `
      <div class="analytics-container">
        <div class="analytics-header">
          <h2>Learning Insights</h2>
          <p>Based on ${insights.user.testsCompleted} completed tests</p>
        </div>
        
        <div class="primary-insight">
          <h3>Key Recommendation</h3>
          <p>${insights.primaryInsight}</p>
        </div>
        
        <div class="insights-grid">
          <div class="insight-card">
            <h3>Performance Trend</h3>
            <div class="trend-indicator trend-${insights.performanceTrends.trend}">
              ${insights.performanceTrends.trend === "improving" ? "↗" :
                insights.performanceTrends.trend === "declining" ? "↘" : "→"}
            </div>
            <p>${insights.performanceTrends.message}</p>
          </div>
          
          <div class="insight-card">
            <h3>Time Management</h3>
            <div class="time-efficiency efficiency-${insights.timeEfficiency.efficiency}">
              ${insights.timeEfficiency.avgSeconds || '?'}s
            </div>
            <p>${insights.timeEfficiency.message}</p>
          </div>
          
          <div class="insight-card">
            <h3>Difficulty</h3>
            <div class="recommendation-indicator recomm-${insights.difficultyRecommendations.recommendation}">
              ${insights.difficultyRecommendations.recommendation.replace(/_/g, ' ')}
            </div>
            <p>${insights.difficultyRecommendations.message}</p>
          </div>
        </div>
        
        <div class="score-history">
          <h3>Recent Score History</h3>
          <div class="history-items">
            ${scoreHistory}
          </div>
        </div>
        
        <div class="knowledge-gaps">
          <h3>Knowledge Areas to Focus On</h3>
          <div class="gap-items">
            ${gapsContent}
          </div>
        </div>
      </div>
    `;
    }

    // Send insights to Gemini API
    async sendInsightsToGemini(insights, apiKey) {
        try {
            // Format insights data into a prompt
            const prompt = this.generateGeminiPrompt(insights);

            // Call Gemini API
            const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-pro:generateContent?key=${apiKey}`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    contents: [{
                        parts: [{
                            text: prompt
                        }]
                    }]
                })
            });

            const data = await response.json();

            if (data.error) {
                console.error("Gemini API error:", data.error);
                return {
                    success: false,
                    message: "Error connecting to Gemini API: " + data.error.message
                };
            }

            // Parse and format the Gemini response
            const geminiResponse = data.candidates?.[0]?.content?.parts?.[0]?.text || "No response from Gemini API";

            return {
                success: true,
                insights: insights,
                geminiResponse: geminiResponse
            };

        } catch (error) {
            console.error("Error sending insights to Gemini:", error);
            return {
                success: false,
                message: "Error connecting to Gemini API: " + error.message
            };
        }
    }

    // Generate prompt for Gemini
    generateGeminiPrompt(insights) {
        return `You are an educational AI assistant. Based on the following quiz performance data, provide 3-5 specific, actionable recommendations to help the student improve their learning. Focus on concrete study strategies, not just general advice.

USER QUIZ DATA:
- Tests completed: ${insights.user.testsCompleted}
- Last score: ${insights.user.lastScore}%
- Performance trend: ${insights.performanceTrends.trend} (${insights.performanceTrends.message})
- Knowledge gaps: ${insights.knowledgeGaps.message}
- Time efficiency: ${insights.timeEfficiency.message}
- Difficulty recommendation: ${insights.difficultyRecommendations.message}

Recent scores:
${insights.quizHistory.map(q => `- ${q.date.toLocaleDateString()}: ${q.score}%`).join('\n')}

Primary insight:
${insights.primaryInsight}

Please provide specific, actionable recommendations that will help this student improve their performance.`;
    }

    // Generate quiz insights component for UI
    async generateQuizInsightsComponent(userEmail, apiKey = null) {
        const insights = await this.generateInsights(userEmail);

        if (!insights.success) {
            return `
        <div class="insights-container error">
          <h2>Could Not Generate Insights</h2>
          <p>${insights.message}</p>
        </div>
      `;
        }

        let geminiContent = '';

        // If API key provided, send to Gemini
        if (apiKey) {
            const geminiResponse = await this.sendInsightsToGemini(insights, apiKey);

            if (geminiResponse.success) {
                geminiContent = `
          <div class="gemini-insights">
            <h3>AI Learning Recommendations</h3>
            <div class="gemini-content">
              ${geminiResponse.geminiResponse.replace(/\n/g, '<br>')}
            </div>
          </div>
        `;
            } else {
                geminiContent = `
          <div class="gemini-insights error">
            <h3>AI Recommendations Unavailable</h3>
            <p>${geminiResponse.message}</p>
          </div>
        `;
            }
        }

        // Combine insights with Gemini content
        const formattedInsights = this.formatInsightsForDisplay(insights);

        return `
      <div class="quiz-insights-dashboard">
        ${formattedInsights}
        ${geminiContent}
      </div>
      <style>
        .quiz-insights-dashboard {
          font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
          max-width: 900px;
          margin: 0 auto;
          background-color: #f5f7fb;
          border-radius: 8px;
          overflow: hidden;
        }
        
        .analytics-container {
          padding: 1.5rem;
        }
        
        .analytics-header {
          text-align: center;
          margin-bottom: 1.5rem;
        }
        
        .primary-insight {
          background-color: #4a6bfa;
          color: white;
          padding: 1rem;
          border-radius: 8px;
          margin-bottom: 1.5rem;
        }
        
        .insights-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
          gap: 1rem;
          margin-bottom: 1.5rem;
        }
        
        .insight-card {
          background-color: white;
          padding: 1rem;
          border-radius: 8px;
          box-shadow: 0 2px 4px rgba(0,0,0,0.1);
        }
        
        .score-history, .knowledge-gaps {
          background-color: white;
          padding: 1rem;
          border-radius: 8px;
          margin-bottom: 1rem;
          box-shadow: 0 2px 4px rgba(0,0,0,0.1);
        }
        
        .history-items, .gap-items {
          margin-top: 1rem;
        }
        
        .score-item, .gap-item {
          display: flex;
          align-items: center;
          margin-bottom: 0.5rem;
          flex-wrap: wrap;
        }
        
        .score-date, .gap-section {
          width: 120px;
          font-size: 0.9rem;
        }
        
        .score-value, .gap-score {
          width: 60px;
          text-align: right;
          font-weight: bold;
        }
        
        .score-bar, .gap-bar {
          height: 8px;
          background-color: #4a6bfa;
          border-radius: 4px;
          margin-top: 4px;
          margin-left: 10px;
          min-width: 10px;
          flex-grow: 1;
        }
        
        .gap-bar {
          background-color: #ff6b6b;
        }
        
        .trend-indicator, .time-efficiency, .recommendation-indicator {
          font-size: 1.5rem;
          font-weight: bold;
          margin: 0.5rem 0;
        }
        
        .trend-improving {
          color: #2ecc71;
        }
        
        .trend-declining {
          color: #e74c3c;
        }
        
        .trend-stable {
          color: #f39c12;
        }
        
        .efficiency-very_fast {
          color: #e74c3c;
        }
        
        .efficiency-efficient {
          color: #2ecc71;
        }
        
        .efficiency-methodical, .efficiency-slow {
          color: #f39c12;
        }
        
        .gemini-insights {
          background-color: white;
          padding: 1.5rem;
          border-radius: 0 0 8px 8px;
          border-top: 3px solid #4a6bfa;
        }
        
        .gemini-content {
          line-height: 1.6;
        }
        
        .error {
          background-color: #fff8f8;
          border-left: 4px solid #e74c3c;
          padding: 1rem;
        }
        
        @media (max-width: 768px) {
          .insights-grid {
            grid-template-columns: 1fr;
          }
        }
      </style>
    `;
    }
}

// Export the analytics module
export default QuizAnalytics;