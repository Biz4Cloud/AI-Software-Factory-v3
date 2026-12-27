# Factory kurulumu

AI Software Factory 0.3.0 · [English](InstallationGuide.md)

Bu kılavuz sizi boş bir bilgisayardan, Factory’nin yazıp denetlediği ve deponuza commit ettiği ilk işe kadar götürür. Terminal kullanmayı bilmeniz yeterli; Factory’yi tanımanız gerekmez.

![VS Code eklentisi Factory runtime’a istek gönderir, runtime worker konteynerlerini başlatır. Worker’lar Claude’u kullanır ve deponuzdaki dosyaları değiştirir; runtime denetlenen sonucu commit eder.](images/install/parts.tr.svg)

*Mavi üç parçayı siz kurarsınız. Runtime, motorun arka planda çalışan halidir: her iş için bir konteyner başlatır ve ikinci bir ajan işi denetledikten sonra sonucu deponuza commit eder.*

## Bölümler

- [1. Gerekenleri kontrol edin](#requirements)
- [2. Motoru kurun](#engine)
- [3. Worker imajını oluşturun](#worker)
- [4. Claude token’ını kaydedin](#token)
- [5. Factory’yi başlatın](#start)
- [6. VS Code eklentisini kurun](#extension)
- [7. Deponuzu bağlayın](#repository)
- [8. İmajı seçin ve kontrol edin](#execution)
- [9. İlk küçük işi verin](#first-job)
- [Bir sorun çıkarsa](#problems)
- [Factory’yi güncelleyin veya kaldırın](#update)

<a id="requirements"></a>

## 1. Gerekenleri kontrol edin

Factory bunların hiçbirini sizin yerinize kurmaz. Önce eksik olanları kurun, sonra buradan devam edin.

| Program | Neden | Gereken |
| --- | --- | --- |
| [Node.js](https://nodejs.org/en/download) | Motoru çalıştırır | Sürüm 24 |
| [Git](https://git-scm.com/downloads) | Factory, Git depolarıyla çalışır | Güncel bir sürüm |
| [Docker](https://docs.docker.com/get-started/get-docker/) | Her ajan kendi konteynerinde çalışır | Windows’ta Docker Desktop, Linux’ta Docker Engine; açık ve Linux konteyneri kullanıyor olmalı |
| [VS Code](https://code.visualstudio.com/download) | Factory’yi gösterir | Güncel bir sürüm ve `code` komutu |
| [Claude Code](https://code.claude.com/docs/en/setup) | Ajanın kendisi | Kurulu ve oturumu açık; Claude aboneliği gerekir |

Hazır paket yayımlanmadığı için bu kılavuz GitHub’daki kaynaktan kurar.

Hepsini birden kontrol edin:

```powershell
node --version
git --version
code --version
claude auth status
docker version --format '{{.Server.Os}} {{.Server.Version}}'
```

Node `v24` ile başlamalı, Claude oturumun açık olduğunu söylemeli, Docker da `linux` ve bir sürüm yazmalı.

### Windows: yerel betiklere izin verin

Yeni kurulmuş bir Windows, npm dahil bütün PowerShell betiklerini engeller. Kendi bilgisayarınızdaki betiklere bir kez izin verin:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

> [!IMPORTANT]
> **Windows 11’de denendi.** Linux komutları aynı tasarıma göre yazıldı, ama yolun tamamı bir Linux masaüstünde denenmedi. macOS’te hiç denenmedi.

<a id="engine"></a>

## 2. Motoru kurun

Motor, `factory` komutudur. Bu kılavuzda her şey `C:\Factory` altında durur. Bütün komutlarda değiştirmek şartıyla başka bir klasör de kullanabilirsiniz.

```powershell
mkdir C:\Factory
cd C:\Factory
git clone https://github.com/Biz4Cloud/AI-Software-Factory-v3.git source
cd source
npm ci
npm run build
npm pack
npm install --global .\ai-software-factory-0.3.0.tgz
factory version
```

Son satır şu olmalı:

```text
{"version":"0.3.0"}
```

<details>
<summary>Linux’ta</summary>

```sh
mkdir -p ~/factory && cd ~/factory
git clone https://github.com/Biz4Cloud/AI-Software-Factory-v3.git source
cd source
npm ci
npm run build
npm pack
npm install --global ./ai-software-factory-0.3.0.tgz
factory version
```

Genel kurulum yönetici izni isterse `sudo` kullanmayın; npm’e size ait bir klasör gösterin: `npm config set prefix ~/.local`.

</details>

<a id="worker"></a>

## 3. Worker imajını oluşturun

Her ajan, bu imajdan açılan yeni bir konteynerde çalışır. İçinde Node.js, Git ve sizdekiyle aynı Claude Code sürümü bulunur. Komutu `source` klasöründe çalıştırın:

```powershell
$claudeVersion = (claude --version).Split(' ')[0]
docker build -f worker/Dockerfile `
  --build-arg BASE_IMAGE=node:24-bookworm-slim `
  --build-arg CLAUDE_CODE_VERSION=$claudeVersion `
  -t factory-worker:0.3.0 worker
```

<details>
<summary>Linux’ta</summary>

```sh
docker build -f worker/Dockerfile \
  --build-arg BASE_IMAGE=node:24-bookworm-slim \
  --build-arg CLAUDE_CODE_VERSION="$(claude --version | cut -d' ' -f1)" \
  -t factory-worker:0.3.0 worker
```

</details>

### Projenizin araçlarını ekleyin

Bu adım isteğe bağlıdır. Az önce oluşturduğunuz imajda yalnızca Node.js, Git ve Claude Code vardır. Projenize bunlar yetiyorsa veya araçları içeren bir imajınız zaten varsa 4. adıma geçin.

Projeniz başka bir araç kullanıyorsa (örneğin Python veya .NET) onu bilgisayarınıza değil, imaja ekleyin; ajanlar yalnızca imajın içindeki araçları çalıştırabilir. Bunun için `factory-worker:0.3.0` üstüne kendi imajınızı kurun, ona başka bir ad verin ve 8. adımda o adı yazın. Python için bir örnek:

```dockerfile
FROM factory-worker:0.3.0
RUN apt-get update && apt-get install -y --no-install-recommends python3 && rm -rf /var/lib/apt/lists/*
```

İmajın içine asla parola veya token koymayın.

<a id="token"></a>

## 4. Claude token’ını kaydedin

Konteynerler bilgisayarınızdaki Claude oturumunu kullanamaz, bu yüzden kendi token’larını alırlar. Bir token oluşturun; tarayıcı açılır ve token terminalde görünür:

```powershell
claude setup-token
```

Şimdi onu bu depodaki başlatma betiğine verin. Betik token’ı ekranda göstermeden sorar ve yalnızca sizin Windows hesabınızın okuyabileceği şekilde şifreli saklar:

```powershell
.\scripts\start-factory.ps1 -SaveToken
```

Bir konteynerin bu token’la Claude’a gerçekten ulaştığını kontrol edin. Yanıt `OK` olmalı:

```powershell
.\scripts\start-factory.ps1 -Check
```

> [!IMPORTANT]
> **Token’a parola gibi davranın.** Onu bir depoya, göreve veya isteğe yazmayın. Token’ı değiştirirseniz Factory’yi durdurup yeniden başlatın; çalışan Factory eski token’ı kullanır.

<a id="start"></a>

## 5. Factory’yi başlatın

```powershell
.\scripts\start-factory.ps1
```

Yanıtta şunlar bulunur:

```text
{"state":"RUNNING","version":"0.3.0","dataHome":"C:\\Factory\\home", …}
```

Factory artık arka planda çalışıyor; terminali kapatabilirsiniz. Bilgisayarı yeniden başlattığınızda aynı komutu bir kez daha çalıştırın.

`C:\Factory\home` **veri klasörüdür** (data home): bir projenin ayarlarını, geçmişini ve loglarını tutar. Onu depolarınızın dışında tutun. Başka bir proje için başka bir veri klasörü kullanın: `.\scripts\start-factory.ps1 -DataHome C:\Factory\home2`.

<details>
<summary>Linux’ta</summary>

İlk satır beklerken token’ı yapıştırın; ekranda görünmez. Değişkeni kendi parola yöneticinizden de doldurabilirsiniz.

```sh
read -rs CLAUDE_CODE_OAUTH_TOKEN
export CLAUDE_CODE_OAUTH_TOKEN
factory runtime start --data-home ~/factory/home
unset CLAUDE_CODE_OAUTH_TOKEN
```

</details>

<a id="extension"></a>

## 6. VS Code eklentisini kurun

Yine `source` klasöründe:

```powershell
cd extensions\vscode
npx --yes @vscode/vsce package --out ai-software-factory-0.3.0.vsix
code --install-extension ai-software-factory-0.3.0.vsix
cd ..\..
```

Linux’ta yolları `/` ile yazın.

![VS Code eklenti listesinde kurulu AI Software Factory 0.3.0](images/install/extension-installed.png)

*Eklenti listede görünür, soldaki çubuğa da bir fabrika simgesi gelir.*

### Veri klasörünün yerini gösterin

VS Code ayarlarını açın (`Ctrl+,`), `factory.` yazıp arayın ve **Data Home** alanını doldurun. Diğer üç alan olduğu gibi kalabilir.

![VS Code ayarlarında dört Factory ayarı; Data Home değeri C:\Factory\home](images/install/extension-settings.png)

*Data Home, Factory’yi başlattığınız klasörle aynı olmalı.*

Fabrika simgesine tıklayın. Factory çalışıyorsa bu sayfayı görürsünüz:

![Factory Overview sayfası: Running, Claude Ready, Docker worker Not ready](images/install/overview-running.png)

*Claude hazır. Worker hazır değil, çünkü Factory henüz imajınızı bilmiyor. Bunu 8. adımda düzelteceksiniz.*

### “The runtime is stopped” yazıyorsa

Önce sayfadaki **Data home** değerini, Factory’yi başlattığınız klasörle karşılaştırın. Farklıysa yukarıdaki **Data Home** ayarını düzeltin; Factory çalışıyordur, eklenti başka yere bakıyordur.

Aynıysa Factory’yi **Start runtime** düğmesiyle değil, 5. adımdaki `start-factory.ps1` ile başlatın. Düğme de çalışır, ama kayıtlı token’ınızı bilmez; bu durumda ajanlar oturum açamaz. **Stop runtime** düğmesini rahatça kullanabilirsiniz.

![Runtime’ın durduğunu söyleyen Factory Overview sayfası](images/install/overview-stopped.png)

*Factory dururken sayfanın görünüşü.*

<a id="repository"></a>

## 7. Deponuzu bağlayın

**Settings** sayfasında **Project** sekmesini açın ve **Add a repository** düğmesine basın. En az bir commit’i olan bir Git deposunun en üst klasörünü seçin. Resimlerde `hello-app` adlı küçük bir örnek kullanılıyor.

![Ad, klasör, onaylı commit, dal ve remote alanlarıyla yeni depo formu](images/install/repository-new.png)

*Factory formu klasöre bakarak doldurur.*

- **Approved commit**, ajanların başlayacağı sürümdür. En son commit kendiliğinden yazılır.
- **Remote** boş kalabilir. O zaman commit’ler bilgisayarınızda kalır; ilk deneme için iyi bir seçimdir. Push için `origin` veya bir adres yazın. Adreste kullanıcı adınız bulunabilir (`https://ad@github.com/…`), ama asla parola veya token bulunmamalıdır.
- **Push after each approved commit** kapalıdır. Factory’nin push etmesini isterseniz sonra açın.

**Add repository** düğmesine basın.

![Ready for work olarak işaretli hello-app deposu](images/install/repository-ready.png)

*“Ready for work”; klasörün, dalın ve commit’in uygun olduğunu gösterir.*

> [!IMPORTANT]
> **Ajanlar çalışırken aynı depoyu elle değiştirmeyin.** Önce kendi değişikliklerinizi commit edin veya kenara alın.

<a id="execution"></a>

## 8. İmajı seçin ve kontrol edin

**Execution** sekmesinde **Prepared worker image** alanına imajınızın adını yazın ve **Save** düğmesine basın.

![Execution sekmesinde factory-worker:0.3.0 imajı ve Save düğmesi](images/install/execution.png)

*Aynı anda on ajan çalışabilir. Küçük bir bilgisayarda 2 veya 3 ile başlayın.*

**Overview** sayfasına dönün ve **Check again** düğmesine basın. Factory kısa bir deneme konteyneri açar.

![Claude Ready ve Docker worker Ready gösteren Overview sayfası](images/install/overview-ready.png)

*İki satırda da Ready yazıyor. Kurulum tamam.*

<a id="first-job"></a>

## 9. İlk küçük işi verin

Bu adım bütün parçaların birlikte çalıştığını gösterir. Claude planınızdan biraz kullanır.

**Work Requests** sayfasını açın, küçük bir şey tarif edin, **Create request**, ardından **Start request** düğmesine basın.

![Başlık ve açıklama alanlarıyla yeni istek formu](images/install/request-new.png)

*Ne istediğinizi kendi sözlerinizle yazın.*

Bir ajan kodu okur ve bir çözüm önerir. Henüz hiçbir şey değişmemiştir. Öneriyi ve değişebilecek dosyaları okuyun. Başka bir şey istiyorsanız konuşmanın altına yazın. Kabul ediyorsanız önerinin sonundaki **Authorize this solution** düğmesine basın ve onaylayın.

![Konuşmanın yanında dosyaları, riskleri ve sınırlarıyla önerilen çözüm](images/install/request-solution.png)

*Öneri sağda. Yalnızca listedeki dosyalar değişebilir.*

Değişikliği bir ajan yazar, başka bir ajan denetler. İkisini de **Overview** sayfasından izleyebilirsiniz.

![Bir ajan görev üzerinde çalışırken Overview sayfası](images/install/overview-working.png)

*Factory iş başında.*

Denetim olumlu biterse Factory commit’i atar.

![Görevin Delivered altında göründüğü Overview sayfası](images/install/overview-delivered.png)

*Görev teslim edildi. Ayrıntılar için üstüne tıklayın.*

![Karşılanan ölçütleri, değişen dosyaları, denetimi ve commit’i gösteren görev sayfası](images/install/task-delivered.png)

*Ne istendi, ne değişti, denetim ve commit.*

Sonuca deponuzda bakın:

```powershell
git log --stat -1
```

> [!TIP]
> **Kurulum bitti.** Daha büyük işler için **Task Plan** sayfasında bir görev planı içe aktarın. Günlük kullanım [Operations](Operations.md) belgesinde (İngilizce) anlatılıyor.

<a id="problems"></a>

## Bir sorun çıkarsa

Mesajlar Factory’nin gösterdiği gibi yazıldı. Her düzeltmeden sonra Overview sayfasında **Check again** düğmesine basın.

### `Factory command unavailable or timed out: ENOENT`

VS Code `factory` komutunu bulamıyor. Yeni `PATH` değerini görmesi için *bütün* VS Code pencerelerini kapatıp yeniden açın. Mesaj sürerse **Cli Path** ayarına `C:\Factory\source\dist\cli\main.js` yolunu yazın.

![Kırmızı Factory command unavailable mesajını gösteren Factory sayfası](images/install/error-command.png)

*Eklenti komutu bulamadığında.*

### `… cannot be loaded because running scripts is disabled on this system`

Windows betikleri engelliyor. [1. adımdaki](#requirements) “Yerel betiklere izin verin” bölümüne bakın.

### `Prepared worker image not available locally`

Yazdığınız adda bir imaj yok. Adı `docker images` listesiyle karşılaştırın veya imajı [3. adımdaki](#worker) gibi oluşturun. Factory imajı kendisi indirmez.

![Overview sayfasında Docker worker Not ready: Prepared worker image not available locally](images/install/error-image.png)

*Sebep, “Docker worker” satırında yazar.*

### `Local Docker capability probe failed`

Docker kurulu ama yanıt vermiyor. Docker Desktop’ı açın ve çalıştığını yazana kadar bekleyin.

### `Docker daemon does not run Linux containers`

Docker Desktop simgesinin menüsünden **Switch to Linux containers** seçin.

### `Worker containers cannot reach the Factory Task MCP endpoint`

Konteyner, Factory’ye geri bağlanamadı. Sebep çoğunlukla güvenlik duvarı veya VPN’dir: Docker’dan gelen yerel bağlantılara izin verin veya bir kez VPN kapalıyken deneyin.

### `Claude Code authentication status did not succeed`

Bilgisayarınızdaki Claude’un oturumu açık değil. `claude auth login` komutunu çalıştırın.

### `Worker Claude Code reported unsuccessful result`

**Agents & Logs** sayfasında o çalışmanın logunu açın. “Not logged in” yazıyorsa Factory token olmadan, çoğunlukla **Start runtime** düğmesiyle başlatılmıştır. **Stop runtime** düğmesine basın ve `start-factory.ps1` ile başlatın. Token’ın süresi dolduysa [4. adımdaki](#token) gibi yenisini kaydedin.

### `The runtime is RUNNING. Stop it first`

Factory zaten çalışıyor. Token’ı değiştirmediyseniz bu bir sorun değildir. Değiştirdiyseniz **Stop runtime** düğmesine basıp yeniden başlatın.

### `This folder is not the top folder of a Git repository`

İçinde `.git` bulunan klasörü seçin, onun altındaki bir klasörü değil.

### `This extension needs a newer Factory engine`

Motor ve eklenti farklı sürümlerden. İkisini de [Güncelleme](#update) bölümündeki gibi yeniden kurun.

<a id="update"></a>

## Factory’yi güncelleyin veya kaldırın

### Güncelleme

Önce süren işlerin bitmesini bekleyin veya onları duraklatın. Veri klasörünüz olduğu gibi kalır. Dosya adlarında sürüm yazar; sürüm değiştiyse adları da değiştirin.

```powershell
factory runtime stop --data-home C:\Factory\home
cd C:\Factory\source
git pull
npm ci
npm run build
npm pack
npm install --global .\ai-software-factory-0.3.0.tgz
cd extensions\vscode
npx --yes @vscode/vsce package --out ai-software-factory-0.3.0.vsix
code --install-extension ai-software-factory-0.3.0.vsix --force
cd ..\..
.\scripts\start-factory.ps1
```

Sonra VS Code penceresini yeniden yükleyin. `worker` klasörü değiştiyse veya konteynerlerde daha yeni bir Claude Code istiyorsanız imajı [3. adımdaki](#worker) gibi yeniden oluşturun.

### Kaldırma

```powershell
factory runtime stop --data-home C:\Factory\home
code --uninstall-extension biz4cloud.ai-software-factory
npm uninstall --global ai-software-factory
docker image rm factory-worker:0.3.0
Remove-Item "$env:LOCALAPPDATA\ai-software-factory" -Recurse
```

Ardından isterseniz `C:\Factory` klasörünü kendiniz silin. İçinde bütün geçmiş ve loglarla veri klasörü ve oraya koyduğunuz depolar vardır. Başka yerdeki depolara dokunulmaz.
