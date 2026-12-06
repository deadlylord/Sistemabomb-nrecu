import MeasurementSettings from './MeasurementSettings';
import VersionHistoryModal from './VersionHistoryModal';
import PlatformDevelopersPanel from './PlatformDevelopersPanel';
import { PLATFORM_OWNER_USER_ID, type PlatformDeveloperGrant } from '../services/developerAccess';
import React, { useState, useMemo, useEffect } from 'react';
import { Company, Store, Seller, Role, View, DEFAULT_COMPANY_ID, ALL_CLIENT_MODULES, DEFAULT_CLIENT_ALLOWED_VIEWS, CompanyModuleInfo, COMPANY_COLOR_PRESETS, ColorPalettePreset } from '../types';
import { formatCOP } from '../constants';
import { compressImage } from '../services/storageService';
import { useAsyncScope } from '../services/useAsyncScope';
import { verifiedIdentityEnabled } from '../services/identityConfig';
import { 
  BuildingStorefrontIcon, UsersIcon, ShieldCheckIcon, 
  SettingsIcon, CheckIcon, CrossIcon, EditIcon, TrashIcon,
  SparklesIcon, DashboardIcon, EyeIcon, EyeOffIcon, StoreIcon,
  InventoryIcon, ReceiptIcon, TruckIcon, SwapIcon, ClipboardListIcon,
  TagIcon, ChartPieIcon, DollarIcon, ContactIcon, AlertTriangleIcon
} from './Icons';

interface DeveloperCenterViewProps {
  isOwner: boolean;
  developerGrants: PlatformDeveloperGrant[];
  onSetPlatformDeveloper: (userId: string, active: boolean) => Promise<void>;
  onCreatePlatformDeveloper: (data: { name: string; username: string; password: string; storeId: string }) => Promise<void>;
  companies: Company[];
  stores: Store[];
  sellers: Seller[];
  roles: Role[];
  activeCompanyId: string;
  onSetActiveCompanyId: (companyId: string) => void;
  onCreateCompany: (company: Partial<Company>, initialStoreName: string, adminUserData?: { name: string; username: string; password: string }) => Promise<void>;
  onUpdateCompany: (company: Company) => Promise<void>;
  onDeleteCompany: (companyId: string) => Promise<void>;
  onCreateStoreForCompany: (companyId: string, store: Partial<Store>) => Promise<void>;
  onUpdateStore: (store: Store) => Promise<void>;
  onDeleteStore: (storeId: string) => Promise<void>;
  onCreateAdminUser: (companyId: string, storeId: string, adminData: { name: string; username: string; password: string }) => Promise<void>;
  onUpdateUser?: (id: string, name: string, password: string, roleId: string, storeId: string, username?: string) => Promise<void>;
  onDeleteUser?: (userId: string) => Promise<void>;
  onToggleUserStatus?: (userId: string) => Promise<void>;
}

const DeveloperCompanyContent: React.FC<DeveloperCenterViewProps & {
  selectedCompanyId: string;
  onSelectCompany: (id: string) => void;
}> = ({
  selectedCompanyId, onSelectCompany,
  isOwner, developerGrants, onSetPlatformDeveloper, onCreatePlatformDeveloper,
  companies,
  stores,
  sellers,
  roles,
  activeCompanyId,
  onSetActiveCompanyId,
  onCreateCompany,
  onUpdateCompany,
  onDeleteCompany,
  onCreateStoreForCompany,
  onUpdateStore,
  onDeleteStore,
  onCreateAdminUser,
  onUpdateUser,
  onDeleteUser,
  onToggleUserStatus
}) => {
  const [isVersionHistoryOpen, setIsVersionHistoryOpen] = useState(false);
  const beginRequest = useAsyncScope(selectedCompanyId);
  const beginLogoRequest = useAsyncScope(selectedCompanyId);
  const [isNewCompanyModalOpen, setIsNewCompanyModalOpen] = useState(false);
  const [isEditCompanyModalOpen, setIsEditCompanyModalOpen] = useState(false);
  const [isNewStoreModalOpen, setIsNewStoreModalOpen] = useState(false);
  const [isNewAdminModalOpen, setIsNewAdminModalOpen] = useState(false);
  const [isEditStoreModalOpen, setIsEditStoreModalOpen] = useState(false);
  const [isEditUserModalOpen, setIsEditUserModalOpen] = useState(false);
  const [editingCompany, setEditingCompany] = useState<Company | null>(null);
  const [editingStore, setEditingStore] = useState<Store | null>(null);
  const [editingUser, setEditingUser] = useState<Seller | null>(null);
  const [moduleSaveToast, setModuleSaveToast] = useState<string | null>(null);

  // Visibility state for passwords
  const [visibleUserPasswords, setVisibleUserPasswords] = useState<Record<string, boolean>>({});
  const [newAdminShowPassword, setNewAdminShowPassword] = useState(false);
  const [editingUserShowPassword, setEditingUserShowPassword] = useState(false);

  // Form states for New Company
  const [newCompanyName, setNewCompanyName] = useState('');
  const [newCompanyNit, setNewCompanyNit] = useState('');
  const [newCompanyPhone, setNewCompanyPhone] = useState('');
  const [newCompanyEmail, setNewCompanyEmail] = useState('');
  const [newCompanyAddress, setNewCompanyAddress] = useState('');
  const [newCompanyMaxStores, setNewCompanyMaxStores] = useState<number>(2);
  const [newCompanyMaxAdmins, setNewCompanyMaxAdmins] = useState<number>(1);
  const [newCompanyMaxSellers, setNewCompanyMaxSellers] = useState<number>(5);
  const [newCompanyInitialStoreName, setNewCompanyInitialStoreName] = useState('Sede Principal');
  const [newCompanyAllowedViews, setNewCompanyAllowedViews] = useState<View[]>(DEFAULT_CLIENT_ALLOWED_VIEWS);
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminUsername, setNewAdminUsername] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [newAdminStoreId, setNewAdminStoreId] = useState('');

  // Form states for New Store
  const [newStoreName, setNewStoreName] = useState('');
  const [newStoreColor, setNewStoreColor] = useState('#ff007f');
  const [newStoreContact, setNewStoreContact] = useState('');
  const [newStoreCash, setNewStoreCash] = useState<number>(0);
  const [newStoreQr, setNewStoreQr] = useState<number>(0);

  // Form states for Editing Store
  const [editStoreName, setEditStoreName] = useState('');
  const [editStoreColor, setEditStoreColor] = useState('#ff007f');
  const [editStoreContact, setEditStoreContact] = useState('');
  const [editStoreCash, setEditStoreCash] = useState<number>(0);
  const [editStoreQr, setEditStoreQr] = useState<number>(0);

  // Form states for Editing User
  const [editUserName, setEditUserName] = useState('');
  const [editUserUsername, setEditUserUsername] = useState('');
  const [editUserPassword, setEditUserPassword] = useState('');
  const [editUserRoleId, setEditUserRoleId] = useState('');
  const [editUserStoreId, setEditUserStoreId] = useState('');

  // Branding Customization States
  const [brandingLogo, setBrandingLogo] = useState<string | null>(null);
  const [brandingPrimary, setBrandingPrimary] = useState<string>('#ff007f');
  const [brandingPrimaryHover, setBrandingPrimaryHover] = useState<string>('#d9006c');
  const [brandingSecondary, setBrandingSecondary] = useState<string>('#8b5cf6');
  const [brandingPresetId, setBrandingPresetId] = useState<string>('fuchsia-glam');
  const [brandingSaveToast, setBrandingSaveToast] = useState<string | null>(null);

  const toggleUserPasswordVisibility = (id: string) => {
    setVisibleUserPasswords(prev => ({
      ...prev,
      [id]: !prev[id]
    }));
  };

  // Loading state
  const [isProcessing, setIsProcessing] = useState(false);

  const activeCompany = useMemo(() => {
    return companies.find(c => c.id === selectedCompanyId);
  }, [companies, selectedCompanyId]);

  useEffect(() => {
    if (activeCompany) {
      setBrandingLogo(activeCompany.logoUrl || null);
      setBrandingPrimary(activeCompany.primaryColor || '#ff007f');
      setBrandingPrimaryHover(activeCompany.primaryColorHover || '#d9006c');
      setBrandingSecondary(activeCompany.secondaryColor || '#8b5cf6');
      setBrandingPresetId(activeCompany.palettePresetId || 'fuchsia-glam');
    }
  }, [activeCompany?.id, activeCompany?.logoUrl, activeCompany?.primaryColor, activeCompany?.primaryColorHover, activeCompany?.secondaryColor, activeCompany?.palettePresetId]);

  useEffect(() => {
    if (!brandingSaveToast) return;
    const timeout = setTimeout(() => setBrandingSaveToast(null), 3500);
    return () => clearTimeout(timeout);
  }, [brandingSaveToast]);
  useEffect(() => {
    if (!moduleSaveToast) return;
    const timeout = setTimeout(() => setModuleSaveToast(null), 3500);
    return () => clearTimeout(timeout);
  }, [moduleSaveToast]);

  const handleApplyPalettePreset = (preset: ColorPalettePreset) => {
    setBrandingPresetId(preset.id);
    setBrandingPrimary(preset.primary);
    setBrandingPrimaryHover(preset.primaryHover);
    setBrandingSecondary(preset.secondary);
  };

  const handleBrandingLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.type.startsWith('image/')) {
        const isCurrent = beginLogoRequest();
        try {
          const compressed = await compressImage(file, 'logo');
          if (!isCurrent()) return;
          setBrandingLogo(compressed);
        } catch (err) {
          if (!isCurrent()) return;
          console.error("Error compressing logo:", err);
          alert("Error al procesar el archivo de imagen.");
        }
      } else {
        alert("Por favor selecciona una imagen válida (PNG, JPG, SVG).");
      }
    }
  };

  const handleRemoveBrandingLogo = () => {
    setBrandingLogo(null);
    const input = document.getElementById('company-branding-logo-upload') as HTMLInputElement;
    if (input) input.value = '';
  };

  const handleSaveBranding = async () => {
    if (!activeCompany) return;
    const isCurrent = beginRequest();
    try {
      setIsProcessing(true);
      await onUpdateCompany({
        ...activeCompany,
        logoUrl: brandingLogo,
        primaryColor: brandingPrimary,
        primaryColorHover: brandingPrimaryHover,
        secondaryColor: brandingSecondary,
        palettePresetId: brandingPresetId
      });
      if (!isCurrent()) return;
      setBrandingSaveToast('¡Identidad y paleta de colores guardadas exitosamente!');
    } catch (err: any) {
      if (!isCurrent()) return;
      console.error(err);
      alert("Error al guardar la personalización de la empresa: " + (err?.message || err));
    } finally {
      if (isCurrent()) setIsProcessing(false);
    }
  };

  const activeCompanyAllowedViews = useMemo(() => {
    if (!activeCompany?.allowedViews || activeCompany.allowedViews.length === 0) {
      return DEFAULT_CLIENT_ALLOWED_VIEWS;
    }
    return activeCompany.allowedViews as View[];
  }, [activeCompany]);

  const companyStores = useMemo(() => {
    if (!activeCompany) return [];
    return stores.filter(s => (s.companyId || 'default_company') === activeCompany.id);
  }, [stores, activeCompany]);

  const companyUsers = useMemo(() => {
    if (!activeCompany) return [];
    const storeIds = new Set(companyStores.map(s => s.id));
    return sellers.filter(s => (isOwner || s.id !== PLATFORM_OWNER_USER_ID && s.platformRole !== 'developer') && ((s.companyId || 'default_company') === activeCompany.id || storeIds.has(s.storeId)));
  }, [sellers, activeCompany, companyStores, isOwner]);

  const getRoleUserType = (role?: Role): 'admin' | 'seller' | 'developer' => {
    if (!role) return 'seller';
    const name = role.name.toLowerCase().trim();
    if (role.userType === 'developer' || name === 'developer' || name === 'desarrollador' || role.permissions?.includes(View.DEVELOPER_CENTER)) return 'developer';
    if (role.userType === 'admin' || name === 'administrator' || name === 'administrador' || role.permissions?.includes(View.ROLE_MANAGER) || role.permissions?.includes(View.CEO_CENTER)) return 'admin';
    return 'seller';
  };

  const companyAdminCount = companyUsers.filter(user => getRoleUserType(roles.find(role => role.id === user.roleId)) === 'admin').length;
  const companySellerCount = companyUsers.filter(user => getRoleUserType(roles.find(role => role.id === user.roleId)) === 'seller').length;
  const maxCompanyAdmins = activeCompany?.maxAdmins ?? companyAdminCount;
  const maxCompanySellers = activeCompany?.maxSellers ?? companySellerCount;

  const handleToggleModule = async (moduleId: View) => {
    if (!activeCompany) return;
    const currentAllowed = activeCompany.allowedViews && activeCompany.allowedViews.length > 0 
      ? (activeCompany.allowedViews as View[])
      : DEFAULT_CLIENT_ALLOWED_VIEWS;
    
    let updated: View[];
    if (currentAllowed.includes(moduleId)) {
      if (currentAllowed.length === 1 && currentAllowed.includes(moduleId)) {
        alert('La empresa debe tener al menos un módulo habilitado.');
        return;
      }
      updated = currentAllowed.filter(v => v !== moduleId);
    } else {
      updated = [...currentAllowed, moduleId];
    }

    const isCurrent = beginRequest();
    try {
      setIsProcessing(true);
      await onUpdateCompany({ ...activeCompany, allowedViews: updated });
      if (!isCurrent()) return;
      const modLabel = ALL_CLIENT_MODULES.find(m => m.id === moduleId)?.label || moduleId;
      const isNowActive = updated.includes(moduleId);
      setModuleSaveToast(`Módulo "${modLabel}" ${isNowActive ? 'habilitado' : 'deshabilitado'} correctamente.`);
    } catch (err: any) {
      if (!isCurrent()) return;
      alert('Error al actualizar módulos: ' + (err?.message || err));
    } finally {
      if (isCurrent()) setIsProcessing(false);
    }
  };

  const handleApplyModulePreset = async (preset: 'all' | 'no_accounting_payroll' | 'standard' | 'pos_only') => {
    if (!activeCompany) return;
    let targetViews: View[] = [];
    if (preset === 'all') {
      targetViews = DEFAULT_CLIENT_ALLOWED_VIEWS;
    } else if (preset === 'no_accounting_payroll') {
      targetViews = DEFAULT_CLIENT_ALLOWED_VIEWS.filter(v => v !== View.ACCOUNTING && v !== View.PAYROLL);
    } else if (preset === 'standard') {
      targetViews = [
        View.DASHBOARD, View.POS, View.INVENTORY, View.PURCHASES, 
        View.LAYAWAY, View.CUSTOMERS, View.INCIDENTS, View.FINANCIAL_RECONCILIATION, 
        View.STORES, View.SELLERS, View.SETTINGS
      ];
    } else if (preset === 'pos_only') {
      targetViews = [View.POS, View.INVENTORY, View.CUSTOMERS, View.SETTINGS];
    }

    const isCurrent = beginRequest();
    try {
      setIsProcessing(true);
      await onUpdateCompany({ ...activeCompany, allowedViews: targetViews });
      if (!isCurrent()) return;
      setModuleSaveToast('Preset de módulos aplicado correctamente a ' + activeCompany.name);
    } catch (err: any) {
      if (!isCurrent()) return;
      alert('Error al aplicar preset de módulos: ' + (err?.message || err));
    } finally {
      if (isCurrent()) setIsProcessing(false);
    }
  };

  const handleCreateCompanySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCompanyName.trim()) {
      alert('Por favor, ingresa el nombre de la empresa.');
      return;
    }

    const isCurrent = beginRequest();
    try {
      setIsProcessing(true);
      if (newAdminUsername.trim() && newAdminPassword.trim().length < 6) {
        alert('Define una contraseña explícita de al menos 6 caracteres para el administrador inicial.');
        return;
      }
      await onCreateCompany(
        {
          name: newCompanyName.trim(),
          nit: newCompanyNit.trim(),
          phone: newCompanyPhone.trim(),
          email: newCompanyEmail.trim(),
          address: newCompanyAddress.trim(),
          maxStores: Number(newCompanyMaxStores) || 1,
          maxAdmins: Math.max(1, Number(newCompanyMaxAdmins) || 1),
          maxSellers: Math.max(0, Number(newCompanyMaxSellers) || 0),
          status: 'active',
          allowedViews: newCompanyAllowedViews
        },
        newCompanyInitialStoreName.trim() || 'Sede Principal',
        newAdminUsername.trim() ? {
          name: newAdminName.trim() || 'Administrador',
          username: newAdminUsername.trim(),
          password: newAdminPassword.trim()
        } : undefined
      );

      if (!isCurrent()) return;
      // Reset form
      setNewCompanyName('');
      setNewCompanyNit('');
      setNewCompanyPhone('');
      setNewCompanyEmail('');
      setNewCompanyAddress('');
      setNewCompanyMaxStores(2);
      setNewCompanyMaxAdmins(1);
      setNewCompanyMaxSellers(5);
      setNewCompanyInitialStoreName('Sede Principal');
      setNewCompanyAllowedViews(DEFAULT_CLIENT_ALLOWED_VIEWS);
      setNewAdminName('');
      setNewAdminUsername('');
      setNewAdminPassword('');
      setIsNewCompanyModalOpen(false);
    } catch (err: any) {
      if (!isCurrent()) return;
      alert('Error creando empresa: ' + (err?.message || err));
    } finally {
      if (isCurrent()) setIsProcessing(false);
    }
  };

  const handleCreateStoreSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany) return;
    if (!newStoreName.trim()) {
      alert('Por favor ingresa un nombre para la sede.');
      return;
    }

    if (companyStores.length >= activeCompany.maxStores) {
      alert(`Esta empresa ya alcanzó su límite de sedes contratadas (${activeCompany.maxStores}). Para agregar más sedes, edita el límite de la empresa primero.`);
      return;
    }

    const isCurrent = beginRequest();
    try {
      setIsProcessing(true);
      await onCreateStoreForCompany(activeCompany.id, {
        name: newStoreName.trim(),
        accentColor: newStoreColor,
        contactInfo: newStoreContact.trim(),
        initialBalances: { cash: Number(newStoreCash) || 0, qr: Number(newStoreQr) || 0 }
      });
      if (!isCurrent()) return;
      setNewStoreName('');
      setNewStoreContact('');
      setNewStoreCash(0);
      setNewStoreQr(0);
      setIsNewStoreModalOpen(false);
    } catch (err: any) {
      if (!isCurrent()) return;
      alert('Error creando sede: ' + (err?.message || err));
    } finally {
      if (isCurrent()) setIsProcessing(false);
    }
  };

  const handleCreateAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany || companyStores.length === 0) {
      alert('Primero debes tener al menos una sede creada en la empresa.');
      return;
    }
    if (!newAdminUsername.trim() || newAdminPassword.trim().length < 6) {
      alert('Por favor ingresa usuario y una contraseña de al menos 6 caracteres.');
      return;
    }

    const targetStoreId = newAdminStoreId || companyStores[0].id;

    const isCurrent = beginRequest();
    try {
      setIsProcessing(true);
      await onCreateAdminUser(activeCompany.id, targetStoreId, {
        name: newAdminName.trim() || 'Administrador',
        username: newAdminUsername.trim(),
        password: newAdminPassword.trim()
      });
      if (!isCurrent()) return;
      setNewAdminName('');
      setNewAdminUsername('');
      setNewAdminPassword('');
      setNewAdminStoreId('');
      setNewAdminShowPassword(false);
      setIsNewAdminModalOpen(false);
    } catch (err: any) {
      if (!isCurrent()) return;
      alert('Error creando administrador: ' + (err?.message || err));
    } finally {
      if (isCurrent()) setIsProcessing(false);
    }
  };

  const handleOpenEditStore = (store: Store) => {
    setEditingStore(store);
    setEditStoreName(store.name || '');
    setEditStoreColor(store.accentColor || '#ff007f');
    setEditStoreContact(store.contactInfo || '');
    setEditStoreCash(store.initialBalances?.cash || 0);
    setEditStoreQr(store.initialBalances?.qr || 0);
    setIsEditStoreModalOpen(true);
  };

  const handleSaveStoreSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStore || !editStoreName.trim()) {
      alert('El nombre de la sede es obligatorio.');
      return;
    }
    const isCurrent = beginRequest();
    try {
      setIsProcessing(true);
      const updatedStore: Store = {
        ...editingStore,
        name: editStoreName.trim(),
        accentColor: editStoreColor,
        contactInfo: editStoreContact.trim(),
        initialBalances: {
          cash: Number(editStoreCash) || 0,
          qr: Number(editStoreQr) || 0,
        }
      };
      await onUpdateStore(updatedStore);
      if (!isCurrent()) return;
      setIsEditStoreModalOpen(false);
      setEditingStore(null);
    } catch (err: any) {
      if (!isCurrent()) return;
      alert('Error actualizando sede: ' + (err?.message || err));
    } finally {
      if (isCurrent()) setIsProcessing(false);
    }
  };

  const handleOpenEditUser = (user: Seller) => {
    setEditingUser(user);
    setEditUserName(user.name || '');
    setEditUserUsername(user.username || '');
    setEditUserPassword(verifiedIdentityEnabled ? '' : (user.password || ''));
    setEditUserRoleId(user.roleId || (roles.length > 0 ? roles[0].id : ''));
    setEditUserStoreId(user.storeId || (companyStores.length > 0 ? companyStores[0].id : ''));
    setEditingUserShowPassword(false);
    setIsEditUserModalOpen(true);
  };

  const handleSaveUserSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser || !editUserName.trim() || (!verifiedIdentityEnabled && !editUserPassword.trim())) {
      alert(verifiedIdentityEnabled ? 'El nombre es obligatorio.' : 'El nombre y la contraseña son obligatorios.');
      return;
    }
    const isCurrent = beginRequest();
    try {
      setIsProcessing(true);
      if (onUpdateUser) {
        await onUpdateUser(
          editingUser.id,
          editUserName.trim(),
          editUserPassword.trim(),
          editUserRoleId,
          editUserStoreId,
          editUserUsername.trim()
        );
      }
      if (!isCurrent()) return;
      setIsEditUserModalOpen(false);
      setEditingUser(null);
    } catch (err: any) {
      if (!isCurrent()) return;
      alert('Error actualizando usuario: ' + (err?.message || err));
    } finally {
      if (isCurrent()) setIsProcessing(false);
    }
  };

  return (
    <div className="space-y-6 animate-fade-in">
      <VersionHistoryModal isOpen={isVersionHistoryOpen} onClose={() => setIsVersionHistoryOpen(false)} />
      {isOwner && <PlatformDevelopersPanel sellers={sellers} stores={stores} grants={developerGrants} onAssign={onSetPlatformDeveloper} onCreate={onCreatePlatformDeveloper} />}
      <MeasurementSettings />
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 border border-indigo-500/30 text-white p-6 rounded-2xl shadow-xl flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-widest bg-indigo-500 text-white shadow-sm">
              SUPERADMIN / DEVELOPER
            </span>
            <span className="text-xs text-indigo-300 font-mono">Modo Multi-Empresa</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight">Centro de Control de Empresas y Sedes</h1>
          <p className="text-sm text-slate-400 mt-1">
            Gestiona las empresas cliente, sus bases de datos, licencias y sedes autorizadas.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button onClick={() => setIsVersionHistoryOpen(true)} className="flex items-center gap-2 border border-indigo-400/40 hover:bg-indigo-800 text-white px-4 py-2.5 rounded-xl font-bold text-sm transition-all">
            <ClipboardListIcon className="w-4 h-4" />
            <span>Historial de versiones</span>
          </button>
          <button
            onClick={() => setIsNewCompanyModalOpen(true)}
            className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-500 text-white px-4 py-2.5 rounded-xl font-bold text-sm shadow-lg shadow-indigo-600/30 active:scale-95 transition-all"
          >
            <SparklesIcon className="w-4 h-4" />
            <span>Nueva Empresa</span>
          </button>
        </div>
      </div>

      {/* Selector & Statistics Overview */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-800 p-4 rounded-xl shadow-sm border border-slate-200 dark:border-slate-700">
          <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Total Empresas</p>
          <p className="text-2xl font-black text-slate-800 dark:text-white mt-1">{companies.length}</p>
        </div>

        <div className="bg-white dark:bg-slate-800 p-4 rounded-xl shadow-sm border border-slate-200 dark:border-slate-700">
          <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Empresas Activas</p>
          <p className="text-2xl font-black text-emerald-500 mt-1">
            {companies.filter(c => c.status === 'active').length}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-800 p-4 rounded-xl shadow-sm border border-slate-200 dark:border-slate-700">
          <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Total Sedes Registradas</p>
          <p className="text-2xl font-black text-indigo-500 mt-1">{stores.length}</p>
        </div>

        <div className="bg-white dark:bg-slate-800 p-4 rounded-xl shadow-sm border border-slate-200 dark:border-slate-700">
          <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Empresa en Vista Actual</p>
          <p className="text-sm font-bold text-accent truncate mt-2">{activeCompany?.name || 'Ninguna'}</p>
        </div>
      </div>

      {/* Main Companies Hub */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        
        {/* LEFT COLUMN: List of Companies */}
        <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-black text-slate-800 dark:text-white">Empresas Clientes</h2>
            <span className="text-xs font-bold text-slate-400 font-mono">{companies.length} regs</span>
          </div>

          <div className="space-y-2 max-h-[600px] overflow-y-auto pr-1">
            {companies.map((comp) => {
              const compStoreCount = stores.filter(s => (s.companyId || 'default_company') === comp.id).length;
              const isSelected = activeCompany?.id === comp.id;

              return (
                <div
                  key={comp.id}
                  onClick={() => onSelectCompany(comp.id)}
                  className={`p-4 rounded-xl border-2 transition-all cursor-pointer flex flex-col gap-2 ${
                    isSelected
                      ? 'border-indigo-500 bg-indigo-50/50 dark:bg-indigo-950/30 shadow-md shadow-indigo-500/10'
                      : 'border-slate-100 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 bg-white dark:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <h3 className="font-bold text-slate-900 dark:text-white text-base leading-snug">{comp.name}</h3>
                      {comp.nit && <p className="text-xs text-slate-400 font-mono">NIT: {comp.nit}</p>}
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                      comp.status === 'active' ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400' : 'bg-red-100 dark:bg-red-950 text-red-600 dark:text-red-400'
                    }`}>
                      {comp.status === 'active' ? 'Activa' : 'Suspendida'}
                    </span>
                  </div>

                  {/* Modules summary badge */}
                  <div className="flex flex-wrap items-center gap-1 text-[10px]">
                    <span className={`px-2 py-0.5 rounded font-mono font-bold ${
                      (comp.allowedViews?.length || DEFAULT_CLIENT_ALLOWED_VIEWS.length) === ALL_CLIENT_MODULES.length
                        ? 'bg-slate-100 dark:bg-slate-700/60 text-slate-600 dark:text-slate-300'
                        : 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400'
                    }`}>
                      {(comp.allowedViews?.length || DEFAULT_CLIENT_ALLOWED_VIEWS.length)}/{ALL_CLIENT_MODULES.length} módulos
                    </span>
                    {comp.allowedViews && !comp.allowedViews.includes(View.ACCOUNTING) && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 font-medium">
                        Sin Contab.
                      </span>
                    )}
                    {comp.allowedViews && !comp.allowedViews.includes(View.PAYROLL) && (
                      <span className="px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 font-medium">
                        Sin Nómina
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-500 pt-2 border-t border-slate-100 dark:border-slate-700/60">
                    <span className="font-medium">
                      Sedes: <strong className="text-slate-800 dark:text-slate-200">{compStoreCount}</strong> / {comp.maxStores}
                    </span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectCompany(comp.id);
                        onSetActiveCompanyId(comp.id);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase transition-all ${
                        activeCompanyId === comp.id 
                          ? 'bg-emerald-500 text-white' 
                          : 'bg-slate-200 dark:bg-slate-700 hover:bg-indigo-600 hover:text-white text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {activeCompanyId === comp.id ? '✓ Conectado' : 'Conectar POS'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* RIGHT TWO COLUMNS: Details of Selected Company */}
        <div className="lg:col-span-2 space-y-6">
          {activeCompany ? (
            <>
              {/* Company Info Card */}
              <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 p-6">
                <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4 pb-4 border-b border-slate-100 dark:border-slate-700">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-xl font-black text-slate-900 dark:text-white">{activeCompany.name}</h2>
                      <span className="px-2 py-0.5 text-[10px] font-bold rounded bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 font-mono">
                        ID: {activeCompany.id}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      {activeCompany.email || 'Sin correo'} • {activeCompany.phone || 'Sin teléfono'} • {activeCompany.address || 'Sin dirección'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => {
                        setEditingCompany(activeCompany);
                        setIsEditCompanyModalOpen(true);
                      }}
                      className="px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 rounded-xl transition-all"
                    >
                      Editar Empresa
                    </button>
                    {activeCompany.id !== 'default_company' && (
                      <button
                        onClick={() => {
                          if (confirm(`¿Estás seguro de eliminar la empresa ${activeCompany.name}? Esta acción no se puede deshacer.`)) {
                            onDeleteCompany(activeCompany.id);
                          }
                        }}
                        className="p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-xl transition-all"
                        title="Eliminar Empresa"
                      >
                        <TrashIcon className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Stores of this company */}
                <div className="mt-6 space-y-4">
                  <div className="flex justify-between items-center">
                    <div>
                      <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                        Sedes Autorizadas ({companyStores.length} de {activeCompany.maxStores} contratadas)
                      </h3>
                      <p className="text-xs text-slate-400">
                        Solo el desarrollador puede crear sedes. Los administradores no tienen permisos para añadir sedes.
                      </p>
                    </div>

                    <button
                      onClick={() => setIsNewStoreModalOpen(true)}
                      disabled={companyStores.length >= activeCompany.maxStores}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                        companyStores.length >= activeCompany.maxStores
                          ? 'bg-slate-200 dark:bg-slate-700 text-slate-400 cursor-not-allowed'
                          : 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-md shadow-indigo-600/20'
                      }`}
                    >
                      <BuildingStorefrontIcon className="w-3.5 h-3.5" />
                      <span>+ Crear Sede</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {companyStores.map(store => (
                      <div key={store.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 flex justify-between items-center">
                        <div className="flex items-center gap-3">
                          <div className="w-3.5 h-3.5 rounded-full shadow-sm flex-shrink-0" style={{ backgroundColor: store.accentColor || '#ff007f' }}></div>
                          <div>
                            <div className="flex items-center gap-2">
                              <p className="text-sm font-bold text-slate-900 dark:text-white uppercase">{store.name}</p>
                              <span className="text-[10px] bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 font-semibold px-1.5 py-0.5 rounded">Sede</span>
                            </div>
                            <p className="text-[10px] text-slate-400 mt-0.5">
                              Efectivo: {formatCOP(store.initialBalances?.cash || 0)} | QR: {formatCOP(store.initialBalances?.qr || 0)}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => handleOpenEditStore(store)}
                            className="p-1.5 text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 rounded-lg transition-all"
                            title="Editar nombre y ajustes de la sede"
                          >
                            <EditIcon className="w-3.5 h-3.5" />
                          </button>
                          {companyStores.length > 1 && (
                            <button
                              onClick={() => {
                                if (confirm(`¿Eliminar la sede ${store.name}?`)) {
                                  onDeleteStore(store.id);
                                }
                              }}
                              className="p-1.5 text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-lg transition-colors"
                              title="Eliminar Sede"
                            >
                              <TrashIcon className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Users / Admins of this company */}
                <div className="mt-8 space-y-4 pt-6 border-t border-slate-100 dark:border-slate-700">
                  <div className="flex justify-between items-center">
                    <div>
                      <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                        Usuarios: {companyAdminCount}/{maxCompanyAdmins} administradores · {companySellerCount}/{maxCompanySellers} vendedores
                      </h3>
                      <p className="text-xs text-slate-400">
                        Los roles personalizados consumen el cupo según su tipo de licencia.
                      </p>
                    </div>

                    <button
                      onClick={() => setIsNewAdminModalOpen(true)}
                      disabled={companyAdminCount >= maxCompanyAdmins}
                      title={companyAdminCount >= maxCompanyAdmins ? 'Límite de administradores alcanzado' : 'Crear administrador'}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-white transition-all shadow-sm ${companyAdminCount >= maxCompanyAdmins ? 'bg-slate-400 cursor-not-allowed' : 'bg-slate-800 hover:bg-slate-700 dark:bg-slate-700 dark:hover:bg-slate-600'}`}
                    >
                      <UsersIcon className="w-3.5 h-3.5" />
                      <span>+ Crear Admin</span>
                    </button>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold uppercase">
                        <tr>
                          <th className="p-2.5 rounded-l-lg">Nombre</th>
                          <th className="p-2.5">Usuario (Login)</th>
                          <th className="p-2.5">Contraseña</th>
                          <th className="p-2.5">Rol</th>
                          <th className="p-2.5">Sede Asignada</th>
                          <th className="p-2.5 text-center">Estado</th>
                          <th className="p-2.5 rounded-r-lg text-right">Acciones</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
                        {companyUsers.map(user => {
                          const userRole = roles.find(r => r.id === user.roleId)?.name || 'Vendedor';
                          const userStore = stores.find(s => s.id === user.storeId)?.name || 'Cualquiera';

                          return (
                            <tr key={user.id} className="hover:bg-slate-50 dark:hover:bg-slate-700/40">
                              <td className="p-2.5 font-bold text-slate-800 dark:text-slate-200">{user.name}</td>
                              <td className="p-2.5 font-mono text-slate-500 font-semibold">{user.username || user.name}</td>
                              <td className="p-2.5">
                                {verifiedIdentityEnabled ? (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                                    Protegida (hash)
                                  </span>
                                ) : (
                                  <div className="flex items-center gap-1.5">
                                    {visibleUserPasswords[user.id] ? (
                                      <span className="font-mono font-bold text-xs bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2 py-0.5 rounded text-slate-800 dark:text-slate-100 select-all">
                                        {user.password || '—'}
                                      </span>
                                    ) : (
                                      <span className="font-mono text-slate-400 tracking-widest text-xs">
                                        ••••••
                                      </span>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => toggleUserPasswordVisibility(user.id)}
                                      className="text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 p-0.5 rounded transition-colors"
                                      title={visibleUserPasswords[user.id] ? "Ocultar clave" : "Ver clave"}
                                    >
                                      {visibleUserPasswords[user.id] ? <EyeOffIcon className="w-3.5 h-3.5" /> : <EyeIcon className="w-3.5 h-3.5" />}
                                    </button>
                                  </div>
                                )}
                              </td>
                              <td className="p-2.5">
                                <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold ${
                                  userRole === 'Administrator' ? 'bg-purple-100 dark:bg-purple-950 text-purple-600 dark:text-purple-400' : 'bg-blue-100 dark:bg-blue-950 text-blue-600 dark:text-blue-400'
                                }`}>
                                  {userRole}
                                </span>
                              </td>
                              <td className="p-2.5 text-slate-600 dark:text-slate-400 uppercase font-medium">{userStore}</td>
                              <td className="p-2.5 text-center">
                                <button
                                  onClick={() => onToggleUserStatus && onToggleUserStatus(user.id)}
                                  className={`px-2 py-0.5 rounded-full text-[9px] font-bold transition-all ${
                                    !user.isDisabled ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-400' : 'bg-red-100 text-red-700 hover:bg-red-200 dark:bg-red-950/60 dark:text-red-400'
                                  }`}
                                  title="Clic para cambiar estado"
                                >
                                  {!user.isDisabled ? 'Activo' : 'Inactivo'}
                                </button>
                              </td>
                              <td className="p-2.5 text-right">
                                <div className="flex justify-end items-center gap-1">
                                  <button
                                    onClick={() => handleOpenEditUser(user)}
                                    className="p-1 text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 rounded transition-colors"
                                    title="Editar Usuario y Contraseña"
                                  >
                                    <EditIcon className="w-3.5 h-3.5" />
                                  </button>
                                  {onDeleteUser && (
                                    <button
                                      onClick={() => onDeleteUser(user.id)}
                                      className="p-1 text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/50 rounded transition-colors"
                                      title="Eliminar usuario"
                                    >
                                      <TrashIcon className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* SECTION: Module & Function Visibility Control */}
                <div className="mt-8 space-y-4 pt-6 border-t border-slate-100 dark:border-slate-700">
                  <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                          Control de Módulos y Funciones Habilitadas
                        </h3>
                        <span className={`px-2.5 py-0.5 rounded-full text-xs font-black font-mono ${
                          activeCompanyAllowedViews.length === ALL_CLIENT_MODULES.length
                            ? 'bg-emerald-100 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300'
                            : 'bg-indigo-100 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300'
                        }`}>
                          {activeCompanyAllowedViews.length} / {ALL_CLIENT_MODULES.length} activos
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Define qué funciones y secciones podrá ver esta empresa. Desactiva Contabilidad, Nómina, u otros módulos con un solo clic.
                      </p>
                    </div>

                    {/* Presets */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mr-1">Presets:</span>
                      <button
                        type="button"
                        disabled={isProcessing}
                        onClick={() => handleApplyModulePreset('all')}
                        className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800 transition-all"
                        title="Habilitar todos los módulos del sistema"
                      >
                        ✓ Todos ({ALL_CLIENT_MODULES.length})
                      </button>
                      <button
                        type="button"
                        disabled={isProcessing}
                        onClick={() => handleApplyModulePreset('no_accounting_payroll')}
                        className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-amber-50 dark:bg-amber-950/50 hover:bg-amber-100 dark:hover:bg-amber-900/60 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-800 transition-all"
                        title="Desactiva Contabilidad y Nómina para esta empresa"
                      >
                        🚫 Sin Contab./Nómina
                      </button>
                      <button
                        type="button"
                        disabled={isProcessing}
                        onClick={() => handleApplyModulePreset('standard')}
                        className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-blue-700 dark:text-blue-400 border border-blue-200 dark:border-blue-800 transition-all"
                        title="Módulos estándar de comercio"
                      >
                        🏬 Estándar
                      </button>
                      <button
                        type="button"
                        disabled={isProcessing}
                        onClick={() => handleApplyModulePreset('pos_only')}
                        className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 text-slate-700 dark:text-slate-300 transition-all"
                        title="Solo Punto de Venta e Inventario"
                      >
                        ⚡ POS Básico
                      </button>
                    </div>
                  </div>

                  {moduleSaveToast && (
                    <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-xs text-emerald-600 dark:text-emerald-400 font-bold flex items-center gap-2 animate-fade-in shadow-xs">
                      <CheckIcon className="w-4 h-4" />
                      <span>{moduleSaveToast}</span>
                    </div>
                  )}

                  {/* Categorized Module Cards Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {(['Ventas y Operación', 'Inventario y Logística', 'Finanzas y Contabilidad', 'Administración y Control'] as const).map(cat => {
                      const catModules = ALL_CLIENT_MODULES.filter(m => m.category === cat);
                      const catActiveCount = catModules.filter(m => activeCompanyAllowedViews.includes(m.id)).length;
                      return (
                        <div key={cat} className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 flex flex-col justify-between space-y-3">
                          <div className="flex items-center justify-between pb-2 border-b border-slate-200/60 dark:border-slate-700">
                            <h4 className="text-xs font-black text-slate-700 dark:text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
                              <span>{cat}</span>
                            </h4>
                            <span className="text-[10px] font-bold font-mono px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-500">
                              {catActiveCount} / {catModules.length}
                            </span>
                          </div>

                          <div className="space-y-2">
                            {catModules.map(mod => {
                              const isAllowed = activeCompanyAllowedViews.includes(mod.id);
                              return (
                                <div
                                  key={mod.id}
                                  onClick={() => !isProcessing && handleToggleModule(mod.id)}
                                  className={`p-2.5 rounded-lg border transition-all cursor-pointer flex items-center justify-between gap-3 select-none ${
                                    isAllowed
                                      ? 'bg-white dark:bg-slate-900 border-indigo-200 dark:border-indigo-800/60 shadow-xs hover:border-indigo-400'
                                      : 'bg-slate-100/60 dark:bg-slate-900/40 border-dashed border-slate-300 dark:border-slate-700/60 opacity-60 hover:opacity-100 hover:border-slate-400'
                                  }`}
                                >
                                  <div className="flex items-start gap-2.5">
                                    <div className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center flex-shrink-0 transition-colors ${
                                      isAllowed ? 'bg-indigo-600 text-white' : 'border border-slate-400 dark:border-slate-600 bg-transparent'
                                    }`}>
                                      {isAllowed && <CheckIcon className="w-3 h-3 stroke-[3]" />}
                                    </div>
                                    <div>
                                      <p className={`text-xs font-bold ${isAllowed ? 'text-slate-900 dark:text-white' : 'text-slate-500'}`}>
                                        {mod.label}
                                      </p>
                                      <p className="text-[10px] text-slate-400 line-clamp-1">
                                        {mod.description}
                                      </p>
                                    </div>
                                  </div>

                                  <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded flex-shrink-0 ${
                                    isAllowed 
                                      ? 'bg-emerald-100 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300' 
                                      : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                                  }`}>
                                    {isAllowed ? 'Activo' : 'Oculto'}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Branding, Logo & Color Palettes Section */}
                <div className="mt-8 space-y-6 pt-6 border-t border-slate-100 dark:border-slate-700">
                  <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                          Personalización de Marca, Paleta de Colores & Logotipo
                        </h3>
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-black font-mono bg-fuchsia-100 dark:bg-fuchsia-950/80 text-fuchsia-700 dark:text-fuchsia-300">
                          🎨 Identidad Visual
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Define la paleta de colores corporativa y el logo exclusivo para <strong className="text-slate-700 dark:text-slate-200">{activeCompany.name}</strong>. Se aplica en toda la interfaz, botones, cabecera y recibos.
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={isProcessing}
                      onClick={handleSaveBranding}
                      className="flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-black shadow-md shadow-indigo-600/20 active:scale-95 transition-all self-start sm:self-auto"
                    >
                      <CheckIcon className="w-4 h-4" />
                      <span>{isProcessing ? 'Guardando...' : 'Guardar y Aplicar Colores'}</span>
                    </button>
                  </div>

                  {brandingSaveToast && (
                    <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-xs text-emerald-600 dark:text-emerald-400 font-bold flex items-center gap-2 animate-fade-in shadow-xs">
                      <CheckIcon className="w-4 h-4" />
                      <span>{brandingSaveToast}</span>
                    </div>
                  )}

                  {/* Logo Management Card */}
                  <div className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-4">
                    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                      <div className="flex items-center gap-4">
                        <div className="w-20 h-20 rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 flex items-center justify-center overflow-hidden shadow-inner flex-shrink-0">
                          {brandingLogo ? (
                            <img src={brandingLogo} alt="Logo Empresa" className="w-full h-full object-contain p-1" />
                          ) : (
                            <div className="text-center p-2 text-slate-400">
                              <SparklesIcon className="w-6 h-6 mx-auto mb-1 opacity-60" />
                              <span className="text-[9px] font-bold block leading-tight">Sin logo</span>
                            </div>
                          )}
                        </div>

                        <div>
                          <h4 className="text-sm font-black text-slate-800 dark:text-slate-100">Logotipo Oficial de la Empresa</h4>
                          <p className="text-xs text-slate-500 mt-0.5">
                            Formato PNG, JPG o SVG. Se muestra en la cabecera superior y en los tiquetes de venta.
                          </p>
                          <div className="flex items-center gap-2 mt-2">
                            <label 
                              htmlFor="company-branding-logo-upload" 
                              className="cursor-pointer px-3 py-1.5 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-600 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 rounded-xl text-xs font-bold transition-all inline-flex items-center gap-1.5 shadow-xs"
                            >
                              <span>📁 Subir / Cambiar Logo</span>
                            </label>
                            <input 
                              id="company-branding-logo-upload" 
                              type="file" 
                              accept="image/png, image/jpeg, image/svg+xml" 
                              onChange={handleBrandingLogoUpload} 
                              className="hidden" 
                            />
                            {brandingLogo && (
                              <button 
                                type="button" 
                                onClick={handleRemoveBrandingLogo}
                                className="px-3 py-1.5 bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800/60 rounded-xl text-xs font-bold hover:bg-red-100 dark:hover:bg-red-900/60 transition-all"
                              >
                                Quitar Logo
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="text-right hidden md:block">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-1">Impacto de Marca</span>
                        <div className="flex items-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                          <span className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">Cabecera</span>
                          <span className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">POS</span>
                          <span className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">Tiquetes</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* 10 Curated Color Palettes */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-black text-slate-700 dark:text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
                        <span>Paletas de Colores Curadas ({COMPANY_COLOR_PRESETS.length} Diseños Profesionales)</span>
                      </h4>
                      <span className="text-[10px] text-slate-400">Haz clic en una paleta para seleccionarla</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
                      {COMPANY_COLOR_PRESETS.map((preset) => {
                        const isSelected = brandingPresetId === preset.id || (brandingPrimary.toLowerCase() === preset.primary.toLowerCase());
                        return (
                          <div
                            key={preset.id}
                            onClick={() => handleApplyPalettePreset(preset)}
                            className={`p-3.5 rounded-2xl border-2 cursor-pointer transition-all relative select-none flex flex-col justify-between ${
                              isSelected
                                ? 'bg-white dark:bg-slate-900 border-indigo-500 shadow-md ring-2 ring-indigo-500/20'
                                : 'bg-slate-50 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                            }`}
                          >
                            <div>
                              {/* Gradient visual bar */}
                              <div className={`h-2.5 w-full rounded-full bg-gradient-to-r ${preset.previewGradient} shadow-xs mb-2.5`}></div>
                              
                              <div className="flex items-start justify-between gap-1.5">
                                <p className="text-xs font-black text-slate-900 dark:text-white leading-tight">
                                  {preset.name}
                                </p>
                                {isSelected && (
                                  <span className="w-4 h-4 rounded-full bg-indigo-600 text-white flex items-center justify-center flex-shrink-0 text-[10px] shadow-xs">
                                    ✓
                                  </span>
                                )}
                              </div>
                              <p className="text-[10px] text-slate-400 mt-1 line-clamp-2 leading-relaxed">
                                {preset.description}
                              </p>
                            </div>

                            {/* Color swatches */}
                            <div className="flex items-center gap-1.5 mt-3 pt-2 border-t border-slate-200/60 dark:border-slate-700/60">
                              <div className="w-5 h-5 rounded-full border border-white dark:border-slate-800 shadow-sm" style={{ backgroundColor: preset.primary }} title={`Principal: ${preset.primary}`}></div>
                              <div className="w-4 h-4 rounded-full border border-white dark:border-slate-800 shadow-sm" style={{ backgroundColor: preset.primaryHover }} title={`Hover: ${preset.primaryHover}`}></div>
                              <div className="w-3.5 h-3.5 rounded-full border border-white dark:border-slate-800 shadow-sm" style={{ backgroundColor: preset.secondary }} title={`Secundario: ${preset.secondary}`}></div>
                              <span className="text-[9px] font-mono font-bold text-slate-500 ml-auto">{preset.primary}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Custom Hex Color Pickers and Live Preview */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-2">
                    {/* Color inputs (7 cols) */}
                    <div className="lg:col-span-7 p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-4">
                      <h4 className="text-xs font-black text-slate-700 dark:text-slate-200 uppercase tracking-wider">
                        Ajuste Manual de Tonos Hexadecimales
                      </h4>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        {/* Primary Color */}
                        <div className="space-y-1.5">
                          <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                            Color Principal
                          </label>
                          <div className="flex items-center gap-2">
                            <input
                              type="color"
                              value={brandingPrimary}
                              onChange={(e) => {
                                setBrandingPrimary(e.target.value);
                                setBrandingPresetId('custom');
                              }}
                              className="w-10 h-10 rounded-xl cursor-pointer border border-slate-300 dark:border-slate-600 p-0.5 bg-white dark:bg-slate-900"
                            />
                            <input
                              type="text"
                              value={brandingPrimary}
                              onChange={(e) => {
                                setBrandingPrimary(e.target.value);
                                setBrandingPresetId('custom');
                              }}
                              className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2 text-xs font-mono font-bold uppercase text-slate-800 dark:text-slate-100"
                            />
                          </div>
                        </div>

                        {/* Hover Color */}
                        <div className="space-y-1.5">
                          <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                            Color Hover (Pasar ratón)
                          </label>
                          <div className="flex items-center gap-2">
                            <input
                              type="color"
                              value={brandingPrimaryHover}
                              onChange={(e) => {
                                setBrandingPrimaryHover(e.target.value);
                                setBrandingPresetId('custom');
                              }}
                              className="w-10 h-10 rounded-xl cursor-pointer border border-slate-300 dark:border-slate-600 p-0.5 bg-white dark:bg-slate-900"
                            />
                            <input
                              type="text"
                              value={brandingPrimaryHover}
                              onChange={(e) => {
                                setBrandingPrimaryHover(e.target.value);
                                setBrandingPresetId('custom');
                              }}
                              className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2 text-xs font-mono font-bold uppercase text-slate-800 dark:text-slate-100"
                            />
                          </div>
                        </div>

                        {/* Secondary Color */}
                        <div className="space-y-1.5">
                          <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                            Color Secundario / Acento 2
                          </label>
                          <div className="flex items-center gap-2">
                            <input
                              type="color"
                              value={brandingSecondary}
                              onChange={(e) => {
                                setBrandingSecondary(e.target.value);
                                setBrandingPresetId('custom');
                              }}
                              className="w-10 h-10 rounded-xl cursor-pointer border border-slate-300 dark:border-slate-600 p-0.5 bg-white dark:bg-slate-900"
                            />
                            <input
                              type="text"
                              value={brandingSecondary}
                              onChange={(e) => {
                                setBrandingSecondary(e.target.value);
                                setBrandingPresetId('custom');
                              }}
                              className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2 text-xs font-mono font-bold uppercase text-slate-800 dark:text-slate-100"
                            />
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Live Preview (5 cols) */}
                    <div className="lg:col-span-5 p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-3 shadow-xs">
                      <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                        <h4 className="text-xs font-black text-slate-800 dark:text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
                          <SparklesIcon className="w-3.5 h-3.5 text-indigo-500" />
                          <span>Vista Previa Interactiva en Vivo</span>
                        </h4>
                        <span className="text-[10px] font-bold text-slate-400 font-mono">{brandingPrimary}</span>
                      </div>

                      <div className="space-y-3 pt-1">
                        {/* Sample active button */}
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            style={{ backgroundColor: brandingPrimary }}
                            className="px-4 py-2 text-white font-black text-xs rounded-xl shadow-md transition-all active:scale-95"
                          >
                            + Botón Acción Principal
                          </button>
                          <span 
                            style={{ color: brandingPrimary, borderColor: brandingPrimary }}
                            className="px-3 py-1.5 border rounded-xl text-xs font-bold bg-slate-50 dark:bg-slate-800"
                          >
                            Badge Activo
                          </span>
                        </div>

                        {/* Sample Mini Header Bar */}
                        <div className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <div 
                              style={{ backgroundColor: brandingPrimary }} 
                              className="w-7 h-7 rounded-lg flex items-center justify-center text-white text-xs font-black overflow-hidden shadow-xs"
                            >
                              {brandingLogo ? (
                                <img src={brandingLogo} alt="Logo" className="w-full h-full object-cover" />
                              ) : (
                                activeCompany.name.charAt(0)
                              )}
                            </div>
                            <span className="text-xs font-black text-slate-800 dark:text-white uppercase truncate max-w-[130px]">
                              {activeCompany.name}
                            </span>
                          </div>
                          <div 
                            style={{ backgroundColor: brandingPrimary }} 
                            className="px-2 py-0.5 rounded-md text-[9px] font-black text-white"
                          >
                            SISTEMA POS
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="bg-white dark:bg-slate-800 rounded-2xl p-12 text-center text-slate-400">
              <BuildingStorefrontIcon className="w-12 h-12 mx-auto mb-2 opacity-50" />
              <p>Selecciona una empresa para gestionar sus sedes y licencias.</p>
            </div>
          )}
        </div>
      </div>

      {/* MODAL: Nueva Empresa */}
      {isNewCompanyModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-700 animate-fade-in max-h-[90vh] overflow-y-auto">
            <h3 className="text-xl font-black text-slate-900 dark:text-white mb-1">Registrar Nueva Empresa</h3>
            <p className="text-xs text-slate-500 mb-4">Crea una nueva organización aislada en la plataforma.</p>

            <form onSubmit={handleCreateCompanySubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Nombre Comercial / Empresa *</label>
                <input
                  type="text"
                  required
                  placeholder="Ej: Boutique Moda & Estilo"
                  value={newCompanyName}
                  onChange={(e) => setNewCompanyName(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">NIT / Cédula</label>
                  <input
                    type="text"
                    placeholder="900.123.456-7"
                    value={newCompanyNit}
                    onChange={(e) => setNewCompanyNit(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Teléfono</label>
                  <input
                    type="text"
                    placeholder="300 123 4567"
                    value={newCompanyPhone}
                    onChange={(e) => setNewCompanyPhone(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Límite de Sedes Contratadas</label>
                  <input
                    type="number"
                    min="1"
                    max="50"
                    required
                    value={newCompanyMaxStores}
                    onChange={(e) => setNewCompanyMaxStores(parseInt(e.target.value) || 1)}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm font-bold text-indigo-600 focus:ring-2 focus:ring-indigo-500 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Nombre Sede Inicial</label>
                  <input
                    type="text"
                    placeholder="Sede Principal"
                    value={newCompanyInitialStoreName}
                    onChange={(e) => setNewCompanyInitialStoreName(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                  />
                </div>
              </div>

              {/* Optional initial Admin */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-700">
                <p className="text-xs font-black text-indigo-600 dark:text-indigo-400 uppercase mb-2">Usuario Administrador Inicial</p>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] text-slate-400 font-bold mb-1">Nombre</label>
                    <input
                      type="text"
                      placeholder="Dueño"
                      value={newAdminName}
                      onChange={(e) => setNewAdminName(e.target.value)}
                      className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg p-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 font-bold mb-1">Usuario</label>
                    <input
                      type="text"
                      placeholder="admin"
                      value={newAdminUsername}
                      onChange={(e) => setNewAdminUsername(e.target.value)}
                      className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg p-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 font-bold mb-1">Contraseña</label>
                    <input
                      type="password"
                      placeholder="Mínimo 6 caracteres"
                      value={newAdminPassword}
                      onChange={(e) => setNewAdminPassword(e.target.value)}
                      className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg p-2 text-xs font-mono"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Límite de Administradores</label>
                  <input type="number" min="1" max="100" required value={newCompanyMaxAdmins}
                    onChange={(e) => setNewCompanyMaxAdmins(parseInt(e.target.value) || 1)}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm font-bold text-indigo-600 focus:ring-2 focus:ring-indigo-500 outline-none" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Límite de Vendedores</label>
                  <input type="number" min="0" max="500" required value={newCompanyMaxSellers}
                    onChange={(e) => setNewCompanyMaxSellers(Math.max(0, parseInt(e.target.value) || 0))}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm font-bold text-indigo-600 focus:ring-2 focus:ring-indigo-500 outline-none" />
                </div>
              </div>

              {/* Modules selection */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-700 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-black text-indigo-600 dark:text-indigo-400 uppercase">
                    Módulos Habilitados ({newCompanyAllowedViews.length}/{ALL_CLIENT_MODULES.length})
                  </p>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setNewCompanyAllowedViews(DEFAULT_CLIENT_ALLOWED_VIEWS)}
                      className="px-2 py-0.5 text-[10px] font-bold rounded bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 hover:bg-emerald-100"
                    >
                      Todos
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewCompanyAllowedViews(DEFAULT_CLIENT_ALLOWED_VIEWS.filter(v => v !== View.ACCOUNTING && v !== View.PAYROLL))}
                      className="px-2 py-0.5 text-[10px] font-bold rounded bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300 hover:bg-amber-100"
                    >
                      Sin Contab./Nómina
                    </button>
                  </div>
                </div>
                
                <div className="grid grid-cols-2 gap-1.5 max-h-40 overflow-y-auto p-1.5 bg-slate-50 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700">
                  {ALL_CLIENT_MODULES.map(m => {
                    const checked = newCompanyAllowedViews.includes(m.id);
                    return (
                      <label key={m.id} className="flex items-center gap-2 p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer text-xs select-none">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setNewCompanyAllowedViews(prev => [...prev, m.id]);
                            } else {
                              setNewCompanyAllowedViews(prev => prev.filter(id => id !== m.id));
                            }
                          }}
                          className="rounded text-indigo-600 focus:ring-indigo-500"
                        />
                        <span className={`truncate text-[11px] ${checked ? 'font-bold text-slate-800 dark:text-slate-200' : 'text-slate-400'}`}>
                          {m.label}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-4">
                <button
                  type="button"
                  onClick={() => setIsNewCompanyModalOpen(false)}
                  className="px-4 py-2 text-xs font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isProcessing}
                  className="px-5 py-2 text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl shadow-lg shadow-indigo-600/30"
                >
                  {isProcessing ? 'Creando...' : 'Crear Empresa'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Crear Sede Autorizada */}
      {isNewStoreModalOpen && activeCompany && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-700 animate-fade-in">
            <h3 className="text-lg font-black text-slate-900 dark:text-white mb-1">Crear Sede Autorizada</h3>
            <p className="text-xs text-slate-500 mb-4">Para la empresa: <strong>{activeCompany.name}</strong></p>

            <form onSubmit={handleCreateStoreSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Nombre de la Sede *</label>
                <input
                  type="text"
                  required
                  placeholder="Ej: Sede Centro, Sede Norte"
                  value={newStoreName}
                  onChange={(e) => setNewStoreName(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm focus:ring-2 focus:ring-indigo-500 outline-none uppercase"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Color Distintivo</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={newStoreColor}
                      onChange={(e) => setNewStoreColor(e.target.value)}
                      className="w-9 h-9 rounded-lg border-0 cursor-pointer p-0 bg-transparent"
                    />
                    <span className="text-xs font-mono">{newStoreColor}</span>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Contacto / Teléfono</label>
                  <input
                    type="text"
                    placeholder="300 000 0000"
                    value={newStoreContact}
                    onChange={(e) => setNewStoreContact(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Saldo Base Efectivo</label>
                  <input
                    type="number"
                    value={newStoreCash}
                    onChange={(e) => setNewStoreCash(parseFloat(e.target.value) || 0)}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Saldo Base QR</label>
                  <input
                    type="number"
                    value={newStoreQr}
                    onChange={(e) => setNewStoreQr(parseFloat(e.target.value) || 0)}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-4">
                <button
                  type="button"
                  onClick={() => setIsNewStoreModalOpen(false)}
                  className="px-4 py-2 text-xs font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isProcessing}
                  className="px-5 py-2 text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl shadow-lg shadow-indigo-600/30"
                >
                  {isProcessing ? 'Creando...' : 'Crear Sede'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Crear Admin para Empresa */}
      {isNewAdminModalOpen && activeCompany && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-700 animate-fade-in">
            <h3 className="text-lg font-black text-slate-900 dark:text-white mb-1">Crear Administrador</h3>
            <p className="text-xs text-slate-500 mb-4">Para: <strong>{activeCompany.name}</strong></p>

            <form onSubmit={handleCreateAdminSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Nombre Completo</label>
                <input
                  type="text"
                  required
                  placeholder="Ej: Carlos Gómez"
                  value={newAdminName}
                  onChange={(e) => setNewAdminName(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Sede de Trabajo Asignada</label>
                <select
                  value={newAdminStoreId || companyStores[0]?.id || ''}
                  onChange={(e) => setNewAdminStoreId(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm"
                >
                  {companyStores.map(st => (
                    <option key={st.id} value={st.id}>{st.name}</option>
                  ))}
                </select>
                <p className="text-[10px] text-slate-400 mt-1">El administrador tendrá permisos de gestión en esta sede y acceso administrativo a la empresa.</p>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Nombre de Usuario (Login)</label>
                <input
                  type="text"
                  required
                  placeholder="admin.carlos"
                  value={newAdminUsername}
                  onChange={(e) => setNewAdminUsername(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm font-mono"
                />
              </div>

              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase">Contraseña</label>
                  <span className="text-[10px] text-indigo-500 font-semibold">Mínimo 6 caracteres</span>
                </div>
                <div className="relative">
                  <input
                    type={newAdminShowPassword ? "text" : "password"}
                    required
                    placeholder="Contraseña segura"
                    value={newAdminPassword}
                    onChange={(e) => setNewAdminPassword(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 pr-10 text-sm font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setNewAdminShowPassword(!newAdminShowPassword)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-indigo-600 p-1"
                    title={newAdminShowPassword ? "Ocultar" : "Mostrar"}
                  >
                    {newAdminShowPassword ? <EyeOffIcon className="w-4 h-4" /> : <EyeIcon className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-4">
                <button
                  type="button"
                  onClick={() => setIsNewAdminModalOpen(false)}
                  className="px-4 py-2 text-xs font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isProcessing}
                  className="px-5 py-2 text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl shadow-lg shadow-indigo-600/30"
                >
                  {isProcessing ? 'Creando...' : 'Crear Usuario Admin'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Editar Sede */}
      {isEditStoreModalOpen && editingStore && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-700 animate-fade-in">
            <h3 className="text-lg font-black text-slate-900 dark:text-white mb-1">Editar Sede</h3>
            <p className="text-xs text-slate-500 mb-4">Modifica el nombre y la configuración operativa de la sede.</p>

            <form onSubmit={handleSaveStoreSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Nombre de la Sede *</label>
                <input
                  type="text"
                  required
                  placeholder="Ej: Sede Principal, Boutique Centro"
                  value={editStoreName}
                  onChange={(e) => setEditStoreName(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm font-bold uppercase focus:ring-2 focus:ring-indigo-500 outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Color Distintivo</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={editStoreColor}
                      onChange={(e) => setEditStoreColor(e.target.value)}
                      className="w-9 h-9 rounded-lg border-0 cursor-pointer p-0 bg-transparent"
                    />
                    <span className="text-xs font-mono">{editStoreColor}</span>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Contacto / Teléfono</label>
                  <input
                    type="text"
                    placeholder="300 000 0000"
                    value={editStoreContact}
                    onChange={(e) => setEditStoreContact(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Saldo Base Efectivo</label>
                  <input
                    type="number"
                    value={editStoreCash}
                    onChange={(e) => setEditStoreCash(parseFloat(e.target.value) || 0)}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Saldo Base QR</label>
                  <input
                    type="number"
                    value={editStoreQr}
                    onChange={(e) => setEditStoreQr(parseFloat(e.target.value) || 0)}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-4">
                <button
                  type="button"
                  onClick={() => setIsEditStoreModalOpen(false)}
                  className="px-4 py-2 text-xs font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isProcessing}
                  className="px-5 py-2 text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl shadow-lg shadow-indigo-600/30"
                >
                  {isProcessing ? 'Guardando...' : 'Guardar Cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Editar Usuario / Admin */}
      {isEditUserModalOpen && editingUser && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-700 animate-fade-in">
            <h3 className="text-lg font-black text-slate-900 dark:text-white mb-1">Editar Usuario / Administrador</h3>
            <p className="text-xs text-slate-500 mb-4">Visualiza y actualiza la contraseña o datos de acceso.</p>

            <form onSubmit={handleSaveUserSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Nombre Completo *</label>
                <input
                  type="text"
                  required
                  value={editUserName}
                  onChange={(e) => setEditUserName(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm font-bold"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Nombre de Usuario (Login)</label>
                <input
                  type="text"
                  placeholder="ej: carlos.admin"
                  value={editUserUsername}
                  onChange={(e) => setEditUserUsername(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm font-mono"
                />
              </div>

              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase">
                    {verifiedIdentityEnabled ? 'Nueva contraseña (opcional)' : 'Contraseña *'}
                  </label>
                  <span className="text-[10px] text-indigo-500 font-semibold">
                    {verifiedIdentityEnabled ? 'Déjala vacía para conservar la actual' : 'Puedes verla o cambiarla'}
                  </span>
                </div>
                <div className="relative">
                  <input
                    type={editingUserShowPassword ? "text" : "password"}
                    required={!verifiedIdentityEnabled}
                    placeholder={verifiedIdentityEnabled ? 'Sin cambios' : undefined}
                    value={editUserPassword}
                    onChange={(e) => setEditUserPassword(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 pr-10 text-sm font-mono font-bold"
                  />
                  <button
                    type="button"
                    onClick={() => setEditingUserShowPassword(!editingUserShowPassword)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-indigo-600 p-1"
                    title={editingUserShowPassword ? "Ocultar" : "Mostrar"}
                  >
                    {editingUserShowPassword ? <EyeOffIcon className="w-4 h-4" /> : <EyeIcon className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Rol</label>
                  <select
                    value={editUserRoleId}
                    onChange={(e) => setEditUserRoleId(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm"
                  >
                    {roles.filter(role => (role.companyId || DEFAULT_COMPANY_ID) === (editingUser?.companyId || DEFAULT_COMPANY_ID)).map(r => (
                      <option key={r.id} value={r.id}>{r.name}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Sede Asignada</label>
                  <select
                    value={editUserStoreId}
                    onChange={(e) => setEditUserStoreId(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm"
                  >
                    {companyStores.map(st => (
                      <option key={st.id} value={st.id}>{st.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-4">
                <button
                  type="button"
                  onClick={() => setIsEditUserModalOpen(false)}
                  className="px-4 py-2 text-xs font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isProcessing}
                  className="px-5 py-2 text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl shadow-lg shadow-indigo-600/30"
                >
                  {isProcessing ? 'Guardando...' : 'Guardar Cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Editar Empresa */}
      {isEditCompanyModalOpen && editingCompany && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 dark:border-slate-700 animate-fade-in">
            <h3 className="text-lg font-black text-slate-900 dark:text-white mb-1">Editar Empresa</h3>
            <p className="text-xs text-slate-500 mb-4">{editingCompany.name}</p>

            <form onSubmit={async (e) => {
              e.preventDefault();
              const isCurrent = beginRequest();
              try {
                setIsProcessing(true);
                await onUpdateCompany(editingCompany);
                if (!isCurrent()) return;
                setIsEditCompanyModalOpen(false);
              } catch (err: any) {
                if (!isCurrent()) return;
                alert('Error actualizando empresa: ' + err?.message);
              } finally {
                if (isCurrent()) setIsProcessing(false);
              }
            }} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Nombre</label>
                <input
                  type="text"
                  required
                  value={editingCompany.name}
                  onChange={(e) => setEditingCompany({ ...editingCompany, name: e.target.value })}
                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Límite de Sedes</label>
                  <input
                    type="number"
                    min="1"
                    max="50"
                    required
                    value={editingCompany.maxStores}
                    onChange={(e) => setEditingCompany({ ...editingCompany, maxStores: parseInt(e.target.value) || 1 })}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm font-bold text-indigo-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Estado</label>
                  <select
                    value={editingCompany.status}
                    onChange={(e) => setEditingCompany({ ...editingCompany, status: e.target.value as 'active' | 'suspended' })}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm"
                  >
                    <option value="active">Activa</option>
                    <option value="suspended">Suspendida</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Teléfono</label>
                <input
                  type="text"
                  value={editingCompany.phone || ''}
                  onChange={(e) => setEditingCompany({ ...editingCompany, phone: e.target.value })}
                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Límite Administradores</label>
                  <input type="number" min={companyAdminCount} max="100" required
                    value={editingCompany.maxAdmins ?? companyAdminCount}
                    onChange={(e) => setEditingCompany({ ...editingCompany, maxAdmins: Math.max(companyAdminCount, parseInt(e.target.value) || 0) })}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm font-bold text-indigo-600" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1">Límite Vendedores</label>
                  <input type="number" min={companySellerCount} max="500" required
                    value={editingCompany.maxSellers ?? companySellerCount}
                    onChange={(e) => setEditingCompany({ ...editingCompany, maxSellers: Math.max(companySellerCount, parseInt(e.target.value) || 0) })}
                    className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl p-2.5 text-sm font-bold text-indigo-600" />
                </div>
              </div>

              {/* Modules selection for existing company */}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase">
                    Módulos ({((editingCompany.allowedViews as View[]) || DEFAULT_CLIENT_ALLOWED_VIEWS).length}/{ALL_CLIENT_MODULES.length})
                  </label>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setEditingCompany({ ...editingCompany, allowedViews: DEFAULT_CLIENT_ALLOWED_VIEWS })}
                      className="px-2 py-0.5 text-[10px] font-bold rounded bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 hover:bg-emerald-100"
                    >
                      Todos
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingCompany({ 
                        ...editingCompany, 
                        allowedViews: DEFAULT_CLIENT_ALLOWED_VIEWS.filter(v => v !== View.ACCOUNTING && v !== View.PAYROLL) 
                      })}
                      className="px-2 py-0.5 text-[10px] font-bold rounded bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300 hover:bg-amber-100"
                    >
                      Sin Contab./Nómina
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5 max-h-44 overflow-y-auto p-1.5 bg-slate-50 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700">
                  {ALL_CLIENT_MODULES.map(m => {
                    const currentViews = (editingCompany.allowedViews as View[]) || DEFAULT_CLIENT_ALLOWED_VIEWS;
                    const checked = currentViews.includes(m.id);
                    return (
                      <label key={m.id} className="flex items-center gap-2 p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer text-xs select-none">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setEditingCompany({ ...editingCompany, allowedViews: [...currentViews, m.id] });
                            } else {
                              setEditingCompany({ ...editingCompany, allowedViews: currentViews.filter(id => id !== m.id) });
                            }
                          }}
                          className="rounded text-indigo-600 focus:ring-indigo-500"
                        />
                        <span className={`truncate text-[11px] ${checked ? 'font-bold text-slate-800 dark:text-slate-200' : 'text-slate-400'}`}>
                          {m.label}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-4">
                <button
                  type="button"
                  onClick={() => setIsEditCompanyModalOpen(false)}
                  className="px-4 py-2 text-xs font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isProcessing}
                  className="px-5 py-2 text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl shadow-lg shadow-indigo-600/30"
                >
                  {isProcessing ? 'Guardando...' : 'Guardar Cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

// Company forms, visible passwords and pending UI feedback belong to the inspected
// company. A new instance also invalidates async completions on A -> B -> A.
const DeveloperCenterView: React.FC<DeveloperCenterViewProps> = props => {
  const [selectedCompanyId, setSelectedCompanyId] = useState(props.activeCompanyId);
  useEffect(() => setSelectedCompanyId(props.activeCompanyId), [props.activeCompanyId]);
  return <DeveloperCompanyContent key={selectedCompanyId} {...props} selectedCompanyId={selectedCompanyId} onSelectCompany={setSelectedCompanyId} />;
};

export default DeveloperCenterView;
