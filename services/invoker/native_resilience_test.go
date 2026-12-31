package invoker

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"code-shield/models"
)

func TestNativeInvoker_DefaultMaxOutputBytesIs256KB(t *testing.T) {
	if got := nativeMaxOutputBytes(models.ComputeResourceConfig{}); got != 256*1024 {
		t.Fatalf("expected default nativeMaxOutputBytes=262144, got %d", got)
	}
	if got := nativeMaxOutputBytes(models.ComputeResourceConfig{MaxOutputBytes: 4096}); got != 4096 {
		t.Fatalf("expected explicit MaxOutputBytes=4096, got %d", got)
	}
}

func TestNativeInvoker_StreamBudgetExhaustedSkipsRetryAndFallback(t *testing.T) {
	var hits int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&hits, 1)
		w.Header().Set("Content-Type", "text/event-stream")
		flusher, _ := w.(http.Flusher)
		_, _ = fmt.Fprintf(w, "data: %s\n\n", `{"choices":[{"delta":{"content":"{\"part\":1,"}}]}`)
		if flusher != nil {
			flusher.Flush()
		}
		select {
		case <-r.Context().Done():
		case <-time.After(5 * time.Second):
		}
	}))
	defer server.Close()

	fallback := &configuredMockInvoker{NameStr: "opencode"}
	RegisterAIInvoker("opencode", fallback)

	origCfg := models.AppConfig
	defer func() { models.AppConfig = origCfg }()
	models.AppConfig.LLM.Resources = []models.ComputeResourceConfig{
		{ID: "opencode", Driver: "opencode", Model: "modelgate/test", Concurrent: 5},
		{
			ID:                      "native",
			Driver:                  "native",
			MaxRetries:              3,
			RetryBackoffMs:          10,
			FirstByteTimeoutSeconds: 5,
			IdleTimeoutSeconds:      5,
			Endpoints: []models.ResourceEndpointConfig{{
				Name:       "ep-1",
				BaseURL:    server.URL,
				Model:      "m1",
				Concurrent: 5,
			}},
		},
	}

	obs := NewCallObservability(AIRequest{}, "native", "native")
	inv := NewNativeInvoker()
	inv.failureThreshold = 1

	err := inv.Invoke(AIRequest{
		PromptMsg:      "long stream",
		OutputPath:     filepath.Join(t.TempDir(), "out.json"),
		TimeoutSeconds: 1,
		ResponseFormat: "json",
		Observability:  obs,
	})
	if err == nil {
		t.Fatal("expected timeout error")
	}
	if got := ClassifyError(err); got != ErrorClassTimeout {
		t.Fatalf("expected ErrorClassTimeout, got %s (err=%v)", got, err)
	}
	if !strings.Contains(err.Error(), "actively streaming") || !strings.Contains(err.Error(), "bytes=") {
		t.Fatalf("expected actively streaming diagnostic message, got %q", err.Error())
	}
	if atomic.LoadInt32(&hits) != 1 {
		t.Fatalf("expected 1 attempt without retry after budget exhaustion, got %d", hits)
	}
	if atomic.LoadInt32(&fallback.InvokedCnt) != 0 {
		t.Fatalf("expected no CLI fallback after budget exhaustion, got %d", fallback.InvokedCnt)
	}
	if inv.cbState != StateClosed || inv.consecutiveFailures != 0 {
		t.Fatalf("healthy slow stream timeout must not trip circuit breaker: state=%v failures=%d", inv.cbState, inv.consecutiveFailures)
	}
	metrics := obs.NativeMetricsSnapshot()
	if metrics == nil || metrics.StreamedBytes == 0 {
		t.Fatalf("expected StreamedBytes > 0 in native metrics, got %+v", metrics)
	}
	snapshot, _ := obs.Console.Snapshot(0, 200)
	for _, ev := range snapshot.Events {
		if strings.Contains(ev.Message, "retry attempt=") {
			t.Fatalf("unexpected retry log after ctx expired: %s", ev.Message)
		}
	}
}

func TestNativeInvoker_StreamOutputExceededFailsFastWithoutRetryOrFallback(t *testing.T) {
	var hits int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&hits, 1)
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = fmt.Fprintf(w, "data: %s\n\n", `{"choices":[{"delta":{"content":"0123456789012345678901234567890123456789"}}]}`)
		_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
	}))
	defer server.Close()

	fallback := &configuredMockInvoker{NameStr: "opencode"}
	RegisterAIInvoker("opencode", fallback)

	origCfg := models.AppConfig
	defer func() { models.AppConfig = origCfg }()
	models.AppConfig.LLM.Resources = []models.ComputeResourceConfig{
		{ID: "opencode", Driver: "opencode", Model: "modelgate/test", Concurrent: 5},
		{
			ID:             "native",
			Driver:         "native",
			MaxRetries:     3,
			RetryBackoffMs: 10,
			MaxOutputBytes: 16,
			Endpoints: []models.ResourceEndpointConfig{{
				Name:       "ep-1",
				BaseURL:    server.URL,
				Model:      "m1",
				Concurrent: 5,
			}},
		},
	}

	inv := NewNativeInvoker()
	inv.failureThreshold = 1
	err := inv.Invoke(AIRequest{
		PromptMsg:      "too large",
		OutputPath:     filepath.Join(t.TempDir(), "out.json"),
		TimeoutSeconds: 10,
		ResponseFormat: "json",
	})
	if err == nil {
		t.Fatal("expected output exceeded error")
	}
	if ClassifyError(err) != ErrorClassOutputInvalid {
		t.Fatalf("expected ErrorClassOutputInvalid, got %s (%v)", ClassifyError(err), err)
	}
	if !strings.Contains(err.Error(), "stream output exceeded 16 bytes") || !strings.Contains(err.Error(), "received=") {
		t.Fatalf("unexpected error message: %v", err)
	}
	if atomic.LoadInt32(&hits) != 1 {
		t.Fatalf("expected fail-fast single attempt, got %d hits", hits)
	}
	if atomic.LoadInt32(&fallback.InvokedCnt) != 0 {
		t.Fatalf("expected no CLI fallback on deterministic output limit, got %d", fallback.InvokedCnt)
	}
	if inv.cbState != StateClosed || inv.consecutiveFailures != 0 {
		t.Fatalf("output_invalid must not trip circuit breaker: state=%v failures=%d", inv.cbState, inv.consecutiveFailures)
	}
}

func TestNativeInvoker_FinishReasonLengthFailsFast(t *testing.T) {
	var hits int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&hits, 1)
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = fmt.Fprintf(w, "data: %s\n\n", `{"choices":[{"delta":{"content":"partial"},"finish_reason":"length"}]}`)
		_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
	}))
	defer server.Close()

	fallback := &configuredMockInvoker{NameStr: "opencode"}
	RegisterAIInvoker("opencode", fallback)

	origCfg := models.AppConfig
	defer func() { models.AppConfig = origCfg }()
	models.AppConfig.LLM.Resources = []models.ComputeResourceConfig{
		{ID: "opencode", Driver: "opencode", Model: "modelgate/test", Concurrent: 5},
		{
			ID:             "native",
			Driver:         "native",
			MaxRetries:     3,
			RetryBackoffMs: 10,
			Endpoints: []models.ResourceEndpointConfig{{
				Name:       "ep-1",
				BaseURL:    server.URL,
				Model:      "m1",
				Concurrent: 5,
			}},
		},
	}

	inv := NewNativeInvoker()
	err := inv.Invoke(AIRequest{
		PromptMsg:      "truncated",
		OutputPath:     filepath.Join(t.TempDir(), "out.json"),
		TimeoutSeconds: 10,
		ResponseFormat: "json",
	})
	if err == nil || ClassifyError(err) != ErrorClassOutputInvalid {
		t.Fatalf("expected ErrorClassOutputInvalid, got %v", err)
	}
	if atomic.LoadInt32(&hits) != 1 || atomic.LoadInt32(&fallback.InvokedCnt) != 0 {
		t.Fatalf("expected 1 hit and 0 fallback, got hits=%d fallback=%d", hits, fallback.InvokedCnt)
	}
}

func TestReadNativeStreamingChatWithContext_WatchdogClassifiesIdleTimeout(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		flusher, _ := w.(http.Flusher)
		_, _ = fmt.Fprintf(w, "data: %s\n\n", `{"choices":[{"delta":{"content":"hi"}}]}`)
		if flusher != nil {
			flusher.Flush()
		}
		time.Sleep(1500 * time.Millisecond)
	}))
	defer server.Close()

	resp, err := http.Get(server.URL)
	if err != nil {
		t.Fatalf("GET failed: %v", err)
	}
	defer resp.Body.Close()

	cfg := models.ComputeResourceConfig{FirstByteTimeoutSeconds: 5, IdleTimeoutSeconds: 1}
	_, _, stats, readErr := readNativeStreamingChatWithContext(context.Background(), resp, cfg, time.Now(), func(level, stream, format string, args ...any) {})
	if readErr == nil {
		t.Fatal("expected idle timeout error")
	}
	if got := ClassifyError(readErr); got != ErrorClassIdleTimeout {
		t.Fatalf("expected ErrorClassIdleTimeout, got %s (%v)", got, readErr)
	}
	if stats.StreamedBytes != 2 || !strings.Contains(readErr.Error(), "idle timeout") {
		t.Fatalf("unexpected stats/error: stats=%+v err=%v", stats, readErr)
	}
}

func TestNativeInvoker_PerEndpointCircuitBreakerSkipsBadEndpoint(t *testing.T) {
	var badHits, goodHits int32
	badServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&badHits, 1)
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte(`{"error":"boom"}`))
	}))
	defer badServer.Close()

	goodServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&goodHits, 1)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"{\"ok\":true}"}}],"usage":{"total_tokens":5}}`))
	}))
	defer goodServer.Close()

	origCfg := models.AppConfig
	defer func() { models.AppConfig = origCfg }()
	models.AppConfig.LLM.Resources = []models.ComputeResourceConfig{{
		ID:             "native",
		Driver:         "native",
		MaxRetries:     2,
		RetryBackoffMs: 1,
		Endpoints: []models.ResourceEndpointConfig{
			{Name: "bad", BaseURL: badServer.URL, Model: "m1", Concurrent: 5},
			{Name: "good", BaseURL: goodServer.URL, Model: "m1", Concurrent: 5},
		},
	}}

	inv := NewNativeInvoker()
	inv.failureThreshold = 1

	// First call hits bad (trips bad endpoint breaker), fails over to good, succeeds.
	if err := inv.Invoke(AIRequest{PromptMsg: "req1", OutputPath: filepath.Join(t.TempDir(), "1.json"), TimeoutSeconds: 10}); err != nil {
		t.Fatalf("first call failed: %v", err)
	}
	// Second call must skip the OPEN bad endpoint and go straight to good.
	if err := inv.Invoke(AIRequest{PromptMsg: "req2", OutputPath: filepath.Join(t.TempDir(), "2.json"), TimeoutSeconds: 10}); err != nil {
		t.Fatalf("second call failed: %v", err)
	}
	if atomic.LoadInt32(&badHits) != 1 {
		t.Fatalf("expected bad endpoint hit only once before being circuit-broken, got %d", badHits)
	}
	if atomic.LoadInt32(&goodHits) != 2 {
		t.Fatalf("expected good endpoint hit twice, got %d", goodHits)
	}
	if inv.cbState != StateClosed {
		t.Fatalf("global circuit breaker should remain CLOSED when healthy endpoint serves traffic, got %v", inv.cbState)
	}
}

func TestNativeInvoker_ParentContextAlreadyExpired(t *testing.T) {
	var hits int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&hits, 1)
		w.WriteHeader(http.StatusOK)
	}))
	defer server.Close()

	fallback := &configuredMockInvoker{NameStr: "opencode"}
	RegisterAIInvoker("opencode", fallback)

	origCfg := models.AppConfig
	defer func() { models.AppConfig = origCfg }()
	models.AppConfig.LLM.Resources = []models.ComputeResourceConfig{
		{ID: "opencode", Driver: "opencode", Model: "modelgate/test", Concurrent: 5},
		{
			ID:     "native",
			Driver: "native",
			Endpoints: []models.ResourceEndpointConfig{{
				Name:       "ep-1",
				BaseURL:    server.URL,
				Model:      "m1",
				Concurrent: 5,
			}},
		},
	}

	expiredCtx, cancel := context.WithDeadline(context.Background(), time.Now().Add(-time.Second))
	defer cancel()

	inv := NewNativeInvoker()
	err := inv.Invoke(AIRequest{
		ParentContext:  expiredCtx,
		PromptMsg:      "should not run",
		OutputPath:     filepath.Join(t.TempDir(), "out.json"),
		TimeoutSeconds: 10,
	})
	if err == nil || !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected DeadlineExceeded, got %v", err)
	}
	if atomic.LoadInt32(&hits) != 0 || atomic.LoadInt32(&fallback.InvokedCnt) != 0 {
		t.Fatalf("expected zero hits and zero fallback, got hits=%d fallback=%d", hits, fallback.InvokedCnt)
	}
}
