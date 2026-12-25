package httpapi

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/thejohnd0e/ProxyWard/internal/apierr"
	"github.com/thejohnd0e/ProxyWard/internal/quicktest"
)

type quickTestRequest struct {
	Proxy          string `json:"proxy"`
	Region         string `json:"region"`
	TimeoutSeconds int    `json:"timeout_seconds"`
}

func (s *Server) registerQuickTestRoutes(mux *http.ServeMux) {
	mux.Handle("POST /api/quick-test", s.auth.Require(http.HandlerFunc(s.quickTest)))
}

func (s *Server) quickTest(w http.ResponseWriter, r *http.Request) {
	var in quickTestRequest
	if !decodeJSON(w, r, &in) {
		return
	}
	if strings.TrimSpace(in.Proxy) == "" {
		apierr.Write(w, http.StatusUnprocessableEntity, "validation_failed", "Please enter a SOCKS5 address.", map[string]string{"proxy": "A SOCKS5 address is required."})
		return
	}
	timeout := 30
	if in.TimeoutSeconds != 0 {
		timeout = in.TimeoutSeconds
	}
	if timeout < 5 || timeout > 120 {
		apierr.Write(w, http.StatusUnprocessableEntity, "validation_failed", "The timeout is outside the allowed range.", map[string]string{"timeout_seconds": "Use a value from 5 to 120 seconds."})
		return
	}
	select {
	case s.quickTestSem <- struct{}{}:
		defer func() { <-s.quickTestSem }()
	default:
		apierr.Write(w, http.StatusTooManyRequests, "busy", "Two quick tests are already running. Try again shortly.", nil)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), time.Duration(timeout+5)*time.Second)
	defer cancel()
	result, err := quicktest.Run(ctx, in.Proxy, in.Region, time.Duration(timeout)*time.Second)
	if err != nil {
		apierr.Write(w, http.StatusUnprocessableEntity, "validation_failed", "The SOCKS5 address could not be tested.", map[string]string{"proxy": err.Error()})
		return
	}
	apierr.JSON(w, http.StatusOK, result)
}
