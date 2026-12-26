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
	Benchmark      string `json:"benchmark"`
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
		apierr.Write(w, http.StatusUnprocessableEntity, "validation_failed", "请输入 SOCKS5 地址。", map[string]string{"proxy": "必须填写 SOCKS5 地址。"})
		return
	}
	timeout := 30
	if in.TimeoutSeconds != 0 {
		timeout = in.TimeoutSeconds
	}
	if timeout < 5 || timeout > 120 {
		apierr.Write(w, http.StatusUnprocessableEntity, "validation_failed", "测速超时时间不在允许范围内。", map[string]string{"timeout_seconds": "请输入 5 到 120 秒之间的数值。"})
		return
	}
	select {
	case s.quickTestSem <- struct{}{}:
		defer func() { <-s.quickTestSem }()
	default:
		apierr.Write(w, http.StatusTooManyRequests, "busy", "当前已有两个测速任务，请稍后再试。", nil)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), time.Duration(timeout+5)*time.Second)
	defer cancel()
	result, err := quicktest.Run(ctx, in.Proxy, in.Region, in.Benchmark, time.Duration(timeout)*time.Second)
	if err != nil {
		apierr.Write(w, http.StatusUnprocessableEntity, "validation_failed", "SOCKS5 地址无法完成测速。", map[string]string{"proxy": err.Error()})
		return
	}
	apierr.JSON(w, http.StatusOK, result)
}
