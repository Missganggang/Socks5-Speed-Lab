// Package quicktest implements the one-off SOCKS5 speed test shown on the
// overview page. It deliberately uses a fixed, reviewed target set so the
// endpoint cannot become an arbitrary server-side request proxy.
package quicktest

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/thejohnd0e/ProxyWard/internal/domain"
	"github.com/thejohnd0e/ProxyWard/internal/proxy"
)

const (
	RegionChina         = "china"
	RegionGlobal        = "global"
	BenchmarkChina      = "china"
	BenchmarkCloudflare = "cloudflare"
	BenchmarkAliyun     = "aliyun"
	BenchmarkTencent    = "tencent"
	BenchmarkBaidu      = "baidu"
	maxBodyBytes        = 4 << 20
)

type Target struct {
	Name string
	URL  string
	Kind string
}

type Check struct {
	Name      string  `json:"name"`
	URL       string  `json:"url"`
	Kind      string  `json:"kind"`
	Status    int     `json:"status,omitempty"`
	LatencyMS float64 `json:"latency_ms,omitempty"`
	SpeedMbps float64 `json:"speed_mbps,omitempty"`
	Bytes     int64   `json:"bytes,omitempty"`
	Error     string  `json:"error,omitempty"`
}

type Result struct {
	Region       string  `json:"region"`
	Benchmark    string  `json:"benchmark"`
	Reachable    bool    `json:"reachable"`
	ExitIP       string  `json:"exit_ip,omitempty"`
	ExitIPError  string  `json:"exit_ip_error,omitempty"`
	AverageMS    float64 `json:"average_ms"`
	DownloadMbps float64 `json:"download_mbps"`
	Checks       []Check `json:"checks"`
}

var latencyTargets = map[string][]Target{
	RegionChina: {
		{Name: "百度连通性", URL: "https://www.baidu.com/favicon.ico", Kind: "latency"},
		{Name: "腾讯连通性", URL: "https://www.qq.com/favicon.ico", Kind: "latency"},
	},
	RegionGlobal: {
		{Name: "Google 连通性", URL: "https://www.google.com/generate_204", Kind: "latency"},
		{Name: "Cloudflare 连通性", URL: "https://www.cloudflare.com/cdn-cgi/trace", Kind: "latency"},
	},
}

var downloadBenchmarks = map[string][]Target{
	BenchmarkChina: {
		{Name: "阿里云下载基准", URL: "https://developer.aliyun.com/", Kind: "download"},
		{Name: "腾讯云下载基准", URL: "https://cloud.tencent.com/", Kind: "download"},
		{Name: "百度下载基准", URL: "https://www.baidu.com/", Kind: "download"},
	},
	BenchmarkCloudflare: {
		{Name: "Cloudflare 下载基准", URL: "https://speed.cloudflare.com/__down?bytes=1048576", Kind: "download"},
	},
	BenchmarkAliyun: {
		{Name: "阿里云下载基准", URL: "https://developer.aliyun.com/", Kind: "download"},
	},
	BenchmarkTencent: {
		{Name: "腾讯云下载基准", URL: "https://cloud.tencent.com/", Kind: "download"},
	},
	BenchmarkBaidu: {
		{Name: "百度下载基准", URL: "https://www.baidu.com/", Kind: "download"},
	},
}

// Run tests one proxy through the selected fixed target profile. The proxy
// password is held only in the parsed request and is never included in Result.
func Run(ctx context.Context, rawProxy, region, benchmark string, timeout time.Duration) (Result, error) {
	region = strings.ToLower(strings.TrimSpace(region))
	if region == "" {
		region = RegionChina
	}
	if _, ok := latencyTargets[region]; !ok {
		return Result{}, errors.New("测速区域只能是 china 或 global")
	}
	if timeout < 5*time.Second || timeout > 120*time.Second {
		return Result{}, errors.New("测速超时时间需在 5 到 120 秒之间")
	}
	benchmark = strings.ToLower(strings.TrimSpace(benchmark))
	if benchmark == "" {
		if region == RegionGlobal {
			benchmark = BenchmarkCloudflare
		} else {
			benchmark = BenchmarkChina
		}
	}
	if _, ok := downloadBenchmarks[benchmark]; !ok {
		return Result{}, errors.New("下载基准只能是 china、cloudflare、aliyun、tencent 或 baidu")
	}
	rawProxy = normalizeSOCKS5(rawProxy)
	p, err := proxy.ParseLine(rawProxy, domain.ProtocolSOCKS5)
	if err != nil {
		return Result{}, errors.New("SOCKS5 地址格式无效")
	}
	if p.Protocol != domain.ProtocolSOCKS5 {
		return Result{}, errors.New("快速测速只支持 SOCKS5 地址")
	}
	client, err := proxy.NewClient(p, timeout)
	if err != nil {
		return Result{}, errors.New("无法创建 SOCKS5 连接")
	}
	defer client.CloseIdleConnections()

	result := Result{Region: region, Benchmark: benchmark}
	ipCtx, cancelIP := childTimeout(ctx, 8*time.Second)
	if ip, ipErr := exitIP(ipCtx, client); ipErr == nil {
		result.ExitIP = ip
	} else {
		result.ExitIPError = compactError(ipErr)
	}
	cancelIP()
	checks := append([]Target{}, latencyTargets[region]...)
	checks = append(checks, downloadBenchmarks[benchmark]...)
	for _, target := range checks {
		stageCtx, cancel := childTimeout(ctx, 12*time.Second)
		result.Checks = append(result.Checks, checkTarget(stageCtx, client, target))
		cancel()
	}
	result.Reachable, result.AverageMS, result.DownloadMbps = summarize(result.Checks)
	return result, nil
}

func normalizeSOCKS5(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if strings.HasPrefix(strings.ToLower(trimmed), "socks5h://") {
		return "socks5://" + trimmed[len("socks5h://"):]
	}
	return trimmed
}

func childTimeout(parent context.Context, maximum time.Duration) (context.Context, context.CancelFunc) {
	if deadline, ok := parent.Deadline(); ok {
		remaining := time.Until(deadline)
		if remaining < maximum {
			maximum = remaining
		}
	}
	return context.WithTimeout(parent, maximum)
}

func exitIP(ctx context.Context, client *http.Client) (string, error) {
	endpoints := []string{
		"https://api.ipify.org",
		"https://checkip.amazonaws.com/",
		"https://api64.ipify.org",
		"https://ipinfo.io/ip",
		"https://ip.sb/",
	}
	var lastErr error
	for _, endpoint := range endpoints {
		attemptCtx, cancel := childTimeout(ctx, 2*time.Second)
		request, err := http.NewRequestWithContext(attemptCtx, http.MethodGet, endpoint, nil)
		if err != nil {
			cancel()
			lastErr = err
			continue
		}
		request.Header.Set("Accept", "text/plain, application/json")
		response, err := client.Do(request)
		if err != nil {
			cancel()
			lastErr = err
			continue
		}
		data, readErr := io.ReadAll(io.LimitReader(response.Body, 4096))
		response.Body.Close()
		cancel()
		if readErr != nil {
			lastErr = readErr
			continue
		}
		if response.StatusCode < 200 || response.StatusCode >= 300 {
			lastErr = fmt.Errorf("HTTP %d", response.StatusCode)
			continue
		}
		ip := strings.TrimSpace(string(data))
		var payload struct {
			IP string `json:"ip"`
		}
		if strings.HasPrefix(ip, "{") && json.Unmarshal(data, &payload) == nil {
			ip = strings.TrimSpace(payload.IP)
		}
		if net.ParseIP(ip) != nil {
			return ip, nil
		}
		lastErr = errors.New("出口 IP 格式无效")
	}
	if lastErr == nil {
		lastErr = errors.New("出口 IP 查询失败")
	}
	return "", lastErr
}

func checkTarget(ctx context.Context, client *http.Client, target Target) Check {
	started := time.Now()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, target.URL, nil)
	if err != nil {
		return Check{Name: target.Name, URL: target.URL, Kind: target.Kind, Error: compactError(err)}
	}
	request.Header.Set("Accept-Encoding", "identity")
	request.Header.Set("User-Agent", "proxyward-quick-test/1.0")
	response, err := client.Do(request)
	if err != nil {
		return Check{Name: target.Name, URL: target.URL, Kind: target.Kind, Error: compactError(err)}
	}
	defer response.Body.Close()
	firstByte := time.Since(started)
	bytes, readErr := io.Copy(io.Discard, io.LimitReader(response.Body, maxBodyBytes))
	elapsed := time.Since(started)
	check := Check{
		Name: target.Name, URL: target.URL, Kind: target.Kind, Status: response.StatusCode,
		LatencyMS: float64(firstByte.Microseconds()) / 1000, Bytes: bytes,
	}
	if target.Kind == "download" && elapsed > 0 {
		check.SpeedMbps = float64(bytes*8) / elapsed.Seconds() / 1_000_000
	}
	switch {
	case readErr != nil:
		check.Error = compactError(readErr)
	case response.StatusCode >= 400:
		check.Error = fmt.Sprintf("HTTP %d", response.StatusCode)
	}
	return check
}

func summarize(checks []Check) (bool, float64, float64) {
	var latency float64
	var latencyCount int
	var totalBytes, totalSeconds float64
	for _, check := range checks {
		if check.Error == "" && check.Status >= 200 && check.Status < 400 {
			latency += check.LatencyMS
			latencyCount++
		}
		if check.Error == "" && check.Kind == "download" && check.Bytes > 0 && check.SpeedMbps > 0 {
			totalBytes += float64(check.Bytes)
			totalSeconds += float64(check.Bytes*8) / (check.SpeedMbps * 1_000_000)
		}
	}
	average := 0.0
	if latencyCount > 0 {
		average = latency / float64(latencyCount)
	}
	speed := 0.0
	if totalSeconds > 0 {
		speed = totalBytes * 8 / totalSeconds / 1_000_000
	}
	return latencyCount > 0, round(average, 1), round(speed, 2)
}

func compactError(err error) string {
	message := strings.TrimSpace(strings.ReplaceAll(err.Error(), "\n", " "))
	if len(message) > 180 {
		return message[:180] + "…"
	}
	return message
}

func round(value float64, digits int) float64 {
	factor := float64(1)
	for i := 0; i < digits; i++ {
		factor *= 10
	}
	return float64(int(value*factor+0.5)) / factor
}
