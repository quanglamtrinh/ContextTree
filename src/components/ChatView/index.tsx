import React, { useState } from 'react';
import { useAppStore } from '@/stores/appStore';
import { Send, Bot, User } from 'lucide-react';

export function ChatView() {
    const {
        promptPack,
        inputMessage,
        setInputMessage,
        createCommit,
        isLoading,
        currentBranch,
    } = useAppStore();

    const messages = promptPack?.messages || [];

    const handleSend = async () => {
        if (!inputMessage.trim()) return;

        // For now, just create a commit with the user message
        // In a full implementation, this would call an LLM
        await createCommit(
            `User message: ${inputMessage.slice(0, 50)}...`,
            inputMessage,
            undefined
        );
        setInputMessage('');
    };

    return (
        <div className="chat-view">
            <div className="chat-header">
                <h2>Chat</h2>
                <span className="branch-badge">{currentBranch}</span>
            </div>

            <div className="messages-container">
                {messages.length === 0 ? (
                    <div className="empty-state">
                        <Bot size={48} className="text-muted" />
                        <p>No messages yet. Start a conversation!</p>
                    </div>
                ) : (
                    messages.map((msg, idx) => (
                        <div
                            key={idx}
                            className={`message ${msg.role}`}
                        >
                            <div className="message-icon">
                                {msg.role === 'user' ? <User size={20} /> : <Bot size={20} />}
                            </div>
                            <div className="message-content">
                                <div className="message-role">{msg.role}</div>
                                <div className="message-text">{msg.content}</div>
                            </div>
                        </div>
                    ))
                )}
            </div>

            <div className="chat-input">
                <input
                    type="text"
                    value={inputMessage}
                    onChange={(e) => setInputMessage(e.target.value)}
                    placeholder="Type a message..."
                    onKeyDown={(e) => e.key === 'Enter' && handleSend()}
                    disabled={isLoading}
                />
                <button
                    onClick={handleSend}
                    disabled={isLoading || !inputMessage.trim()}
                    className="send-button"
                >
                    <Send size={20} />
                </button>
            </div>
        </div>
    );
}
